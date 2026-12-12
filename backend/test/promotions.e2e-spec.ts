/**
 * Store promotions: owners create codes and automatic offers; checkout applies them,
 * splits the discount across lines (commission on the discounted value), books the
 * net sale in the ledger, enforces usage limits and releases a use when an unpaid
 * order expires.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { SessionService } from '../src/auth/session.service';
import { UsersService } from '../src/auth/users.service';
import { ReservationExpiryService } from '../src/checkout/reservation-expiry.service';
import { configureApp } from '../src/main';
import { sweepUntil } from './sweep-helpers';
import { PrismaService } from '../src/prisma/prisma.service';
import { RedisService } from '../src/redis/redis.service';

const naira = (n: number) => n * 100;
const rnd = () => String(Math.floor(Math.random() * 1e7)).padStart(7, '0');
const tag = Math.random().toString(36).slice(2, 7);
const CODE = `SAVE${tag.toUpperCase()}`;

type Quote = {
  groups: {
    discountKobo: number;
    promotion: { name: string; code: string | null; label: string } | null;
  }[];
  discountKobo: number;
  grandTotalKobo: number;
  promo: {
    code: string;
    applied: boolean;
    message: string;
    betterOffer: boolean;
  } | null;
};
type Order = {
  ref: string;
  totals: { discountKobo: number; grandTotalKobo: number };
  subOrders: { ref: string; discountKobo: number }[];
  promoCode: string | null;
};

describe('Promotions', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const api = () => request(app.getHttpServer());
  const s = {
    id: '',
    slug: '',
    speaker: '',
    cable: '',
    owner: '',
    staff: '',
    codeId: '',
    autoId: '',
  };

  async function buyer() {
    const u = await app
      .get(UsersService)
      .customerForVerifiedPhone(`+234802${rnd()}`, 'Promo Buyer');
    const { token } = await app.get(SessionService).create(u.id, 'sms_otp');
    return { id: u.id, auth: `Bearer ${token}` };
  }
  type Buyer = Awaited<ReturnType<typeof buyer>>;

  const add = (b: Buyer, variantId: string, qty: number) =>
    api()
      .post('/api/v1/cart/items')
      .set('Authorization', b.auth)
      .send({ variantId, qty })
      .expect(200);
  const quote = async (b: Buyer, promoCode?: string) =>
    (
      await api()
        .post('/api/v1/checkout/quote')
        .set('Authorization', b.auth)
        .send({ state: 'Lagos', promoCode })
        .expect(200)
    ).body as Quote;
  const place = (b: Buyer, totalNaira: number, promoCode?: string) =>
    api()
      .post('/api/v1/checkout/orders')
      .set('Authorization', b.auth)
      .send({
        idempotencyKey: randomUUID(),
        contactName: 'Promo Buyer',
        address: { state: 'Lagos', area: 'Yaba', line: '1 Road' },
        paymentMethod: 'CARD',
        whatsappUpdates: false,
        expectedTotalKobo: naira(totalNaira),
        promoCode,
      });
  const pay = async (b: Buyer, ref: string) => {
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
  };
  const createPromo = (auth: string, body: object) =>
    api()
      .post('/api/v1/merchant/promotions')
      .set('Authorization', auth)
      .send(body);
  const patchPromo = (id: string, body: object) =>
    api()
      .patch(`/api/v1/merchant/promotions/${id}`)
      .set('Authorization', s.owner)
      .send(body);
  const used = async (id: string) =>
    (await prisma.promotion.findUniqueOrThrow({ where: { id } })).usedCount;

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
        slug: `promo-${tag}`,
        name: `Promo Shop ${tag}`,
        city: 'Lagos',
        state: 'Lagos',
        status: 'APPROVED',
        verifiedAt: new Date(),
        deliveryRates: {
          create: [
            { state: 'Lagos', feeKobo: BigInt(naira(1000)), etaText: '1 day' },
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
            sku: `PR-${rnd()}-${tag}`,
            name: 'Default',
            priceKobo: BigInt(naira(price)),
            stock: 100,
          },
        })
      ).id;
    };
    const member = async (role: 'OWNER' | 'STAFF') => {
      const u = await prisma.user.create({
        data: {
          name: `Promo ${role}`,
          email: `promo-${role.toLowerCase()}-${tag}@example.test`,
          emailVerifiedAt: new Date(),
          roles: { create: [{ role: 'MERCHANT' }] },
          memberships: { create: [{ merchantId: m.id, role }] },
        },
      });
      return `Bearer ${(await app.get(SessionService).create(u.id, 'password')).token}`;
    };
    Object.assign(s, {
      id: m.id,
      slug: m.slug,
      speaker: await variant(`Promo Speaker ${tag}`, 10_000),
      cable: await variant(`Promo Cable ${tag}`, 2_001),
      owner: await member('OWNER'),
      staff: await member('STAFF'),
    });
  });

  afterAll(async () => {
    await prisma.promotion.updateMany({
      where: { merchantId: s.id },
      data: { active: false },
    });
    await prisma.product.updateMany({
      where: { merchantId: s.id },
      data: { status: 'ARCHIVED' },
    });
    await app.close();
  });

  it('lets only owners create promotions, with checked values and unique codes', async () => {
    const good = {
      name: 'Ten off',
      code: ` save${tag} `,
      type: 'PERCENT',
      percentOff: 10,
      maxDiscountKobo: naira(1_500),
      minSpendKobo: naira(5_000),
    };
    await createPromo(s.staff, good).expect(403);
    await createPromo(s.owner, { ...good, code: 'NO SPACES!' }).expect(400);
    await createPromo(s.owner, { ...good, percentOff: undefined }).expect(400);
    await createPromo(s.owner, { ...good, percentOff: 95 }).expect(400);
    await createPromo(s.owner, {
      ...good,
      startsAt: '2027-01-02T00:00:00Z',
      endsAt: '2027-01-01T00:00:00Z',
    }).expect(400);

    const created = await createPromo(s.owner, good).expect(201);
    expect(created.body).toMatchObject({
      code: CODE,
      automatic: false,
      perCustomerLimit: 1,
      status: 'ACTIVE',
      label: '10% off (up to ₦1,500) on orders of ₦5,000 or more',
    });
    s.codeId = (created.body as { id: string }).id;

    const dup = await createPromo(s.owner, good).expect(409);
    expect((dup.body as { code: string }).code).toBe('CODE_TAKEN');

    const audit = await prisma.auditLog.findFirst({
      where: { action: 'promotion.created', targetId: s.codeId },
    });
    expect(audit).not.toBeNull();
  });

  it('applies a code at checkout and explains when it can’t', async () => {
    const b = await buyer();
    await add(b, s.cable, 1); // ₦2,001: under the ₦5,000 minimum
    const low = await quote(b, CODE.toLowerCase());
    expect(low.promo).toMatchObject({ applied: false });
    expect(low.promo?.message).toContain('Spend ₦5,000 or more');
    expect(low.discountKobo).toBe(0);
    await place(b, 2_001 + 1_000, CODE).expect(422);

    const bad = await quote(b, 'NOPE123');
    expect(bad.promo).toMatchObject({
      applied: false,
      message: 'That code isn’t valid.',
    });

    await add(b, s.speaker, 1); // ₦12,001 → 10% = ₦1,200.10, floored to kobo
    const q = await quote(b, CODE);
    expect(q.promo).toMatchObject({ applied: true });
    expect(q.discountKobo).toBe(120_010);
    expect(q.groups[0].promotion).toMatchObject({ code: CODE });
    expect(q.grandTotalKobo).toBe(naira(12_001 + 1_000) - 120_010);
  });

  it('places an order with the code: discount split over lines, commission and ledger on the discounted value', async () => {
    const b = await buyer();
    await add(b, s.speaker, 1);
    await add(b, s.cable, 1);
    const res = await api()
      .post('/api/v1/checkout/orders')
      .set('Authorization', b.auth)
      .send({
        idempotencyKey: randomUUID(),
        contactName: 'Promo Buyer',
        address: { state: 'Lagos', area: 'Yaba', line: '1 Road' },
        paymentMethod: 'CARD',
        whatsappUpdates: false,
        expectedTotalKobo: naira(13_001) - 120_010,
        promoCode: CODE,
      })
      .expect(201);
    const order = res.body as Order;
    expect(order.totals.discountKobo).toBe(120_010);
    expect(order.subOrders[0].discountKobo).toBe(120_010);
    expect(order.promoCode).toBe(CODE);
    expect(await used(s.codeId)).toBe(1);

    const items = await prisma.orderItem.findMany({
      where: { merchantOrder: { ref: order.subOrders[0].ref } },
    });
    expect(items.reduce((t, i) => t + Number(i.discountKobo), 0)).toBe(120_010);
    for (const i of items) {
      const net = Number(i.unitPriceKobo) * i.qty - Number(i.discountKobo);
      expect(Number(i.discountKobo)).toBeGreaterThan(0);
      expect(Number(i.commissionKobo)).toBe(
        Math.round((net * i.commissionRateBps) / 10_000),
      );
    }

    await pay(b, order.ref);
    const sale = await prisma.ledgerEntry.findFirstOrThrow({
      where: { merchantOrder: { ref: order.subOrders[0].ref }, type: 'SALE' },
    });
    expect(Number(sale.amountKobo)).toBe(naira(13_001) - 120_010);

    const list = (
      await api()
        .get('/api/v1/merchant/promotions')
        .set('Authorization', s.staff)
        .expect(200)
    ).body as {
      id: string;
      usedCount: number;
      results: { orders: number; discountKobo: number; salesKobo: number };
    }[];
    expect(list.find((p) => p.id === s.codeId)).toMatchObject({
      usedCount: 1,
      results: {
        orders: 1,
        discountKobo: 120_010,
        salesKobo: naira(12_001),
      },
    });

    // Once per customer.
    await add(b, s.speaker, 1);
    const again = await quote(b, CODE);
    expect(again.promo).toMatchObject({
      applied: false,
      message: 'You’ve already used this code.',
    });
    await place(b, 11_000, CODE).expect(422);

    // Rejected by the store: the refund is what the customer actually paid.
    await api()
      .post(`/api/v1/merchant/orders/${order.subOrders[0].ref}/reject`)
      .set('Authorization', s.owner)
      .send({ reason: 'out_of_stock' })
      .expect(200);
    const refund = await prisma.refund.findFirstOrThrow({
      where: { merchantOrder: { ref: order.subOrders[0].ref } },
    });
    expect(Number(refund.amountKobo)).toBe(naira(13_001) - 120_010);
  });

  it('stops at the overall limit and gives a use back when an unpaid order expires', async () => {
    await patchPromo(s.codeId, { totalLimit: 0 }).expect(400);
    await patchPromo(s.codeId, { totalLimit: 2 }).expect(200);

    const c = await buyer();
    await add(c, s.speaker, 1); // ₦10,000 → ₦1,000 off
    const o = (await place(c, 10_000, CODE).expect(201)).body as Order;
    expect(await used(s.codeId)).toBe(2);

    const d = await buyer();
    await add(d, s.speaker, 1);
    expect((await quote(d, CODE)).promo).toMatchObject({
      applied: false,
      message: 'That code has been fully used.',
    });

    await prisma.order.update({
      where: { ref: o.ref },
      data: { holdUntil: new Date(Date.now() - 1000) },
    });
    expect(
      await sweepUntil(
        () => app.get(ReservationExpiryService).releaseExpired(),
        o.ref,
      ),
    ).toContain(o.ref);
    expect(await used(s.codeId)).toBe(1);
    const r = await prisma.promotionRedemption.findFirstOrThrow({
      where: { order: { ref: o.ref } },
    });
    expect(r.releasedAt).not.toBeNull();
    expect((await quote(d, CODE)).promo).toMatchObject({ applied: true });
    // The customer whose order expired can use it again too.
    await add(c, s.speaker, 1);
    expect((await quote(c, CODE)).promo).toMatchObject({ applied: true });

    await patchPromo(s.codeId, { totalLimit: null }).expect(200);
  });

  it('applies an automatic free-delivery offer, shown publicly without codes', async () => {
    const created = await createPromo(s.owner, {
      name: 'Free delivery weekend',
      type: 'FREE_DELIVERY',
      minSpendKobo: naira(15_000),
    }).expect(201);
    s.autoId = (created.body as { id: string }).id;
    expect(created.body).toMatchObject({
      automatic: true,
      perCustomerLimit: null,
    });

    const pub = (
      await api().get(`/api/v1/stores/${s.slug}/promotions`).expect(200)
    ).body as { name: string; label: string }[];
    expect(pub).toEqual([
      expect.objectContaining({
        name: 'Free delivery weekend',
        label: 'Free delivery on orders of ₦15,000 or more',
      }),
    ]);
    expect(JSON.stringify(pub)).not.toContain(CODE);

    const e = await buyer();
    await add(e, s.speaker, 1);
    expect((await quote(e)).discountKobo).toBe(0); // under ₦15,000
    await add(e, s.speaker, 1); // ₦20,000
    const auto = await quote(e);
    expect(auto.discountKobo).toBe(naira(1_000));
    expect(auto.groups[0].promotion).toMatchObject({ code: null });
    // A code the customer types takes the place of the automatic offer.
    expect((await quote(e, CODE)).discountKobo).toBe(naira(1_500));
    // …but never one that saves less: the automatic offer stays, the code isn't spent.
    const small = `SMALL${tag.toUpperCase()}`;
    await createPromo(s.owner, {
      name: 'Small',
      code: small,
      type: 'FIXED',
      amountOffKobo: naira(500),
    }).expect(201);
    const worse = await quote(e, small);
    expect(worse.discountKobo).toBe(naira(1_000));
    expect(worse.groups[0].promotion).toMatchObject({ code: null });
    expect(worse.promo).toMatchObject({ applied: false, betterOffer: true });
    expect(worse.promo?.message).toContain(
      'already saves you ₦1,000, more than this code',
    );

    const o = (await place(e, 20_000).expect(201)).body as Order;
    expect(o.totals.discountKobo).toBe(naira(1_000));
    const items = await prisma.orderItem.findMany({
      where: { merchantOrder: { ref: o.subOrders[0].ref } },
    });
    expect(items.every((i) => i.discountKobo === 0n)).toBe(true);
    await pay(e, o.ref);
    const sale = await prisma.ledgerEntry.findFirstOrThrow({
      where: { merchantOrder: { ref: o.subOrders[0].ref }, type: 'SALE' },
    });
    expect(Number(sale.amountKobo)).toBe(naira(20_000));

    // Paused: gone from the store page and from checkout.
    await patchPromo(s.autoId, { active: false }).expect(200);
    expect(
      (await api().get(`/api/v1/stores/${s.slug}/promotions`).expect(200)).body,
    ).toEqual([]);
    const f = await buyer();
    await add(f, s.speaker, 2);
    expect((await quote(f)).discountKobo).toBe(0);
  });
});
