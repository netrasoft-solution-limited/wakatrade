/** Seller Centre analytics: figures from real paid orders, ranges, comparisons and CSV export. */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { SessionService } from '../src/auth/session.service';
import { UsersService } from '../src/auth/users.service';
import { configureApp } from '../src/main';
import { PrismaService } from '../src/prisma/prisma.service';
import { RedisService } from '../src/redis/redis.service';

const naira = (n: number) => n * 100;
const rnd = () => String(Math.floor(Math.random() * 1e7)).padStart(7, '0');
const tag = Math.random().toString(36).slice(2, 7);
/** Lagos calendar date `daysAgo` days before today. */
const day = (daysAgo: number) =>
  new Date(Date.now() + 3_600_000 - daysAgo * 86_400_000)
    .toISOString()
    .slice(0, 10);

type Report = {
  range: { days: number; grain: string };
  summary: {
    salesKobo: number;
    orders: number;
    units: number;
    customers: number;
    commissionKobo: number;
    deliveryFeesKobo: number;
    earningsKobo: number;
    averageOrderKobo: number;
  };
  previous: { salesKobo: number };
  series: { bucket: string; salesKobo: number; orders: number }[];
  products: {
    name: string;
    units: number;
    salesKobo: number;
    sharePct: number;
  }[];
  states: { state: string; salesKobo: number }[];
  channels: { key: string; orders: number }[];
  paymentMethods: { key: string; orders: number }[];
  customers: { new: number; returning: number; returningSalesKobo: number };
  fulfilment: {
    paidOrders: number;
    accepted: number;
    acceptanceRatePct: number | null;
    rejected: number;
    rejectReasons: { reason: string; count: number }[];
    delivered: number;
    averageMinutesToAccept: number | null;
  };
};

describe('Merchant analytics', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const api = () => request(app.getHttpServer());
  const s = { id: '', slug: '', speaker: '', formula: '', auth: '' };
  const buyers: { id: string; auth: string }[] = [];

  async function buyer() {
    const u = await app
      .get(UsersService)
      .customerForVerifiedPhone(`+234801${rnd()}`, 'Analytics Buyer');
    const { token } = await app.get(SessionService).create(u.id, 'sms_otp');
    const b = { id: u.id, auth: `Bearer ${token}` };
    buyers.push(b);
    return b;
  }

  /** Buys lines (₦ prices: speaker 10,000; formula item 2,000) + ₦1,000 Lagos delivery; returns the sub-order ref. */
  async function buy(
    b: { auth: string },
    lines: [string, number, number][],
    state = 'Lagos',
  ) {
    for (const [variantId, qty] of lines)
      await api()
        .post('/api/v1/cart/items')
        .set('Authorization', b.auth)
        .send({ variantId, qty })
        .expect(200);
    const total =
      lines.reduce((t, [, qty, price]) => t + qty * price, 0) +
      (state === 'Lagos' ? 1_000 : 2_000);
    const o = await api()
      .post('/api/v1/checkout/orders')
      .set('Authorization', b.auth)
      .send({
        idempotencyKey: randomUUID(),
        contactName: 'Analytics Buyer',
        address: { state, area: 'Test', line: '1 Road' },
        paymentMethod: 'CARD',
        whatsappUpdates: false,
        expectedTotalKobo: naira(total),
      })
      .expect(201);
    const ref = (o.body as { ref: string }).ref;
    const init = await api()
      .post(`/api/v1/orders/${ref}/payments`)
      .set('Authorization', b.auth)
      .expect(201);
    await api()
      .post(
        `/api/v1/dev/payments/sandbox/${(init.body as { reference: string }).reference}`,
      )
      .send({ outcome: 'success' })
      .expect(200);
    return { ref, sub: `${ref}-A` };
  }

  const report = async (from: string, to: string) =>
    (
      await api()
        .get('/api/v1/merchant/analytics')
        .query({ from, to })
        .set('Authorization', s.auth)
        .expect(200)
    ).body as Report;
  const act = (sub: string, action: string, body: object = {}) =>
    api()
      .post(`/api/v1/merchant/orders/${sub}/${action}`)
      .set('Authorization', s.auth)
      .send(body)
      .expect(200);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication({ rawBody: true });
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    const redis = app.get(RedisService).client;
    const stale = await redis.keys('rl:*');
    if (stale.length) await redis.del(...stale);

    const m = await prisma.merchant.create({
      data: {
        slug: `analytics-${tag}`,
        name: `Analytics Shop ${tag}`,
        city: 'Lagos',
        state: 'Lagos',
        status: 'APPROVED',
        verifiedAt: new Date(),
        deliveryRates: {
          create: [
            { state: 'Lagos', feeKobo: BigInt(naira(1000)), etaText: '1 day' },
            { state: 'Oyo', feeKobo: BigInt(naira(2000)), etaText: '2 days' },
          ],
        },
      },
    });
    const audio = await prisma.category.findUniqueOrThrow({
      where: { slug: 'audio' },
    });
    const variant = async (name: string, price: number) => {
      const p = await prisma.product.create({
        data: {
          merchantId: m.id,
          categoryId: audio.id,
          name,
          status: 'PUBLISHED',
        },
      });
      return (
        await prisma.variant.create({
          data: {
            productId: p.id,
            merchantId: m.id,
            sku: `AN-${rnd()}-${tag}`,
            name: 'Default',
            priceKobo: BigInt(naira(price)),
            stock: 100,
          },
        })
      ).id;
    };
    const owner = await prisma.user.create({
      data: {
        name: 'Analytics Owner',
        email: `analytics-${tag}@example.test`,
        emailVerifiedAt: new Date(),
        roles: { create: [{ role: 'MERCHANT' }] },
        memberships: { create: [{ merchantId: m.id, role: 'OWNER' }] },
      },
    });
    Object.assign(s, {
      id: m.id,
      slug: m.slug,
      speaker: await variant(`Analytics Speaker ${tag}`, 10_000),
      formula: await variant(`=HYPERLINK("http://evil") ${tag}`, 2_000),
      auth: `Bearer ${(await app.get(SessionService).create(owner.id, 'password')).token}`,
    });

    // Ada: an old order 40 days ago (so she's returning), then one today.
    const ada = await buyer();
    const old = await buy(ada, [[s.speaker, 1, 10_000]]);
    await prisma.order.update({
      where: { ref: old.ref },
      data: { paidAt: new Date(Date.now() - 40 * 86_400_000) },
    });
    const today = await buy(ada, [
      [s.speaker, 2, 10_000],
      [s.formula, 1, 2_000],
    ]);
    // Bayo: new, orders to Oyo, through WhatsApp.
    const bayo = await buyer();
    const wa = await buy(bayo, [[s.formula, 3, 2_000]], 'Oyo');
    await prisma.order.update({
      where: { ref: wa.ref },
      data: { channel: 'WHATSAPP' },
    });
    // Chi: rejected — counts against acceptance, not as a sale.
    const chi = await buyer();
    const rejected = await buy(chi, [[s.speaker, 1, 10_000]]);

    await act(today.sub, 'accept');
    await act(today.sub, 'dispatch', { courier: 'GIG Logistics' });
    await act(today.sub, 'deliver');
    await act(wa.sub, 'accept');
    await act(rejected.sub, 'reject', { reason: 'out_of_stock' });
  });

  afterAll(async () => {
    await prisma.product.updateMany({
      where: { merchantId: s.id },
      data: { status: 'ARCHIVED' },
    });
    await app.close();
  });

  it('reports sales, earnings and breakdowns for the last 7 days', async () => {
    const r = await report(day(6), day(0));
    expect(r.range).toEqual({
      from: day(6),
      to: day(0),
      days: 7,
      grain: 'day',
    });
    // Ada 22,000 + Bayo 6,000; Chi rejected and Ada's old order outside the range.
    expect(r.summary).toMatchObject({
      salesKobo: naira(28_000),
      orders: 2,
      units: 6,
      customers: 2,
      deliveryFeesKobo: naira(3_000),
      averageOrderKobo: naira(14_000),
    });
    const commission = await prisma.orderItem.aggregate({
      _sum: { commissionKobo: true },
      where: {
        merchantOrder: {
          merchantId: s.id,
          fulfilmentStatus: { notIn: ['REJECTED', 'CANCELLED'] },
          order: { paidAt: { gte: new Date(`${day(6)}T00:00:00+01:00`) } },
        },
      },
    });
    expect(r.summary.commissionKobo).toBe(
      Number(commission._sum.commissionKobo),
    );
    expect(r.summary.earningsKobo).toBe(
      naira(31_000) - r.summary.commissionKobo,
    );

    expect(r.series).toHaveLength(7);
    expect(r.series[6]).toMatchObject({
      bucket: day(0),
      salesKobo: naira(28_000),
      orders: 2,
    });
    expect(r.products.map((p) => [p.units, p.salesKobo, p.sharePct])).toEqual([
      [2, naira(20_000), 71.4],
      [4, naira(8_000), 28.6],
    ]);
    expect(r.states.map((x) => [x.state, x.salesKobo])).toEqual([
      ['Lagos', naira(22_000)],
      ['Oyo', naira(6_000)],
    ]);
    expect(
      Object.fromEntries(r.channels.map((c) => [c.key, c.orders])),
    ).toEqual({ WEB: 1, WHATSAPP: 1 });
    expect(r.paymentMethods).toEqual([
      expect.objectContaining({ key: 'CARD', orders: 2 }),
    ]);
    expect(r.customers).toEqual({
      new: 1,
      returning: 1,
      returningSalesKobo: naira(22_000),
      returningSharePct: 78.6,
    });
    expect(r.fulfilment).toMatchObject({
      paidOrders: 3,
      accepted: 2,
      acceptanceRatePct: 67,
      rejected: 1,
      rejectReasons: [{ reason: 'out_of_stock', count: 1 }],
      delivered: 1,
    });
    expect(r.fulfilment.averageMinutesToAccept).not.toBeNull();
  });

  it('compares with the period before and picks week/month buckets for long ranges', async () => {
    const r = await report(day(29), day(0));
    expect(r.previous.salesKobo).toBe(naira(10_000)); // Ada's order 40 days ago
    expect((await report(day(89), day(0))).range.grain).toBe('week');
    const year = await report(day(364), day(0));
    expect(year.range.grain).toBe('month');
    expect(year.series.length).toBeGreaterThanOrEqual(12);
    expect(year.summary.salesKobo).toBe(naira(38_000));
    await api()
      .get('/api/v1/merchant/analytics')
      .query({ from: day(0), to: day(3) })
      .set('Authorization', s.auth)
      .expect(400);
    await api()
      .get('/api/v1/merchant/analytics')
      .query({ from: day(400), to: day(0) })
      .set('Authorization', s.auth)
      .expect(400);
    await api()
      .get('/api/v1/merchant/analytics')
      .query({ from: 'last week', to: day(0) })
      .set('Authorization', s.auth)
      .expect(400);
  });

  it('exports order lines as CSV that spreadsheets open safely', async () => {
    const res = await api()
      .get('/api/v1/merchant/analytics/export.csv')
      .query({ from: day(6), to: day(0) })
      .set('Authorization', s.auth)
      .expect(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toBe(
      `attachment; filename="wakatrade-${s.slug}-${day(6)}-to-${day(0)}.csv"`,
    );
    const lines = res.text
      .replace(/^\uFEFF/, '')
      .trim()
      .split('\r\n');
    expect(lines[0]).toMatch(/^Paid at \(Lagos\),Order,Status/);
    expect(lines).toHaveLength(1 + 4); // header + 4 order lines (rejected order included, marked REJECTED)
    expect(res.text).toContain('REJECTED');
    // A product named like a formula can't run in Excel or Sheets.
    expect(res.text).toContain(`"'=HYPERLINK(""http://evil"") ${tag}"`);
  });
});
