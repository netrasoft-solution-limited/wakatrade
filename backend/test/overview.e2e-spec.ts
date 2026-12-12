/** Seller Centre home: attention counts and sales figures from real paid orders. */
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

type Overview = {
  store: { slug: string; status: string };
  period: string;
  sales: {
    salesKobo: number;
    orders: number;
    units: number;
    averageOrderKobo: number;
    previous: { salesKobo: number };
  };
  daily: { day: string; salesKobo: number; orders: number }[];
  topProducts: { name: string; units: number; salesKobo: number }[];
  attention: {
    toAccept: number;
    nextAcceptRef: string | null;
    toShip: number;
    lowStock: { product: string; variant: string; stock: number }[];
  };
  listings: { published: number; drafts: number };
  recentOrders: { ref: string; totalKobo: number }[];
};

describe('Merchant overview', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const api = () => request(app.getHttpServer());
  const ids = { shop: '', a: '', b: '', other: '', otherShop: '' };
  let merchantAuth = '';

  async function shop(slug: string) {
    return prisma.merchant.create({
      data: {
        slug: `${slug}-${tag}`,
        name: `${slug} ${tag}`,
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
  }

  async function product(
    merchantId: string,
    name: string,
    price: number,
    stock: number,
    lowStockAt = 5,
  ) {
    const audio = await prisma.category.findUniqueOrThrow({
      where: { slug: 'audio' },
    });
    const p = await prisma.product.create({
      data: {
        merchantId,
        categoryId: audio.id,
        name,
        status: 'PUBLISHED',
        lowStockAt,
      },
    });
    const v = await prisma.variant.create({
      data: {
        productId: p.id,
        merchantId,
        sku: `OV-${rnd()}-${tag}`,
        name: 'Default',
        priceKobo: BigInt(naira(price)),
        stock,
      },
    });
    return v.id;
  }

  /** A customer buys and pays; returns the sub-order ref. */
  async function paidOrder(lines: [string, number][], total: number) {
    const phone = `+234805${rnd()}`;
    const user = await app
      .get(UsersService)
      .customerForVerifiedPhone(phone, 'Overview Buyer');
    const { token } = await app.get(SessionService).create(user.id, 'sms_otp');
    const auth = `Bearer ${token}`;
    for (const [variantId, qty] of lines)
      await api()
        .post('/api/v1/cart/items')
        .set('Authorization', auth)
        .send({ variantId, qty })
        .expect(200);
    const order = await api()
      .post('/api/v1/checkout/orders')
      .set('Authorization', auth)
      .send({
        idempotencyKey: randomUUID(),
        contactName: 'Overview Buyer',
        address: { state: 'Lagos', area: 'Yaba', line: '1 Test Road' },
        paymentMethod: 'CARD',
        whatsappUpdates: false,
        expectedTotalKobo: naira(total),
      })
      .expect(201);
    const ref = (order.body as { ref: string }).ref;
    const init = await api()
      .post(`/api/v1/orders/${ref}/payments`)
      .set('Authorization', auth)
      .expect(201);
    await api()
      .post(
        `/api/v1/dev/payments/sandbox/${(init.body as { reference: string }).reference}`,
      )
      .send({ outcome: 'success' })
      .expect(200);
    return `${ref}-A`;
  }

  const overview = async (query: Record<string, string> = {}) =>
    (
      await api()
        .get('/api/v1/merchant/overview')
        .query(query)
        .set('Authorization', merchantAuth)
        .expect(200)
    ).body as Overview;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication({ rawBody: true });
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    const redis = app.get(RedisService).client;
    const stale = await redis.keys('rl:pay:*');
    if (stale.length) await redis.del(...stale);

    const s = await shop('overview-shop');
    const o = await shop('overview-other');
    Object.assign(ids, {
      shop: s.id,
      otherShop: o.id,
      a: await product(s.id, `Overview Speaker ${tag}`, 10_000, 50),
      b: await product(s.id, `Overview Cable ${tag}`, 2_000, 4), // starts at low stock
      other: await product(o.id, `Other Store Item ${tag}`, 50_000, 50),
    });
    const owner = await prisma.user.create({
      data: {
        name: `Owner ${tag}`,
        email: `owner-${tag}@example.test`,
        emailVerifiedAt: new Date(),
        roles: { create: [{ role: 'MERCHANT' }] },
        memberships: { create: [{ merchantId: s.id, role: 'OWNER' }] },
      },
    });
    const { token } = await app
      .get(SessionService)
      .create(owner.id, 'password');
    merchantAuth = `Bearer ${token}`;
  });

  afterAll(async () => {
    await prisma.product.updateMany({
      where: { merchantId: { in: [ids.shop, ids.otherShop] } },
      data: { status: 'ARCHIVED' },
    });
    await app.close();
  });

  it('starts empty', async () => {
    const o = await overview();
    expect(o.period).toBe('7d');
    expect(o.sales).toMatchObject({
      salesKobo: 0,
      orders: 0,
      units: 0,
      averageOrderKobo: 0,
    });
    expect(o.daily).toHaveLength(7);
    expect(o.attention.lowStock.map((l) => l.product)).toEqual([
      `Overview Cable ${tag}`,
    ]);
    expect(o.listings.published).toBe(2);
  });

  it('counts paid sales, skips rejected ones and other stores, and lists what needs doing', async () => {
    // ₦20,000 + ₦1,000 delivery; then ₦10,000 + 2 cables ₦4,000 + ₦1,000.
    const first = await paidOrder([[ids.a, 2]], 21_000);
    const second = await paidOrder(
      [
        [ids.a, 1],
        [ids.b, 2],
      ],
      15_000,
    );
    const rejected = await paidOrder([[ids.a, 1]], 11_000);
    await paidOrder([[ids.other, 1]], 51_000); // another store's sale

    await api()
      .post(`/api/v1/merchant/orders/${rejected}/reject`)
      .set('Authorization', merchantAuth)
      .send({ reason: 'pricing_error' })
      .expect((r) => expect(r.status).toBeLessThan(300));
    await api()
      .post(`/api/v1/merchant/orders/${first}/accept`)
      .set('Authorization', merchantAuth)
      .send({})
      .expect(200);

    const o = await overview({ period: 'today' });
    // Items only (delivery isn't sales): 20,000 + 14,000.
    expect(o.sales).toMatchObject({
      salesKobo: naira(34_000),
      orders: 2,
      units: 5,
      averageOrderKobo: naira(17_000),
    });
    expect(o.daily).toHaveLength(7);
    expect(o.daily[6].salesKobo).toBe(naira(34_000));
    expect(o.topProducts.map((t) => [t.name, t.units, t.salesKobo])).toEqual([
      [`Overview Speaker ${tag}`, 3, naira(30_000)],
      [`Overview Cable ${tag}`, 2, naira(4_000)],
    ]);
    expect(o.attention).toMatchObject({
      toAccept: 1,
      nextAcceptRef: second,
      toShip: 1,
    });
    // The cable sold 2 of 4: still low (2 ≤ 5).
    expect(o.attention.lowStock).toEqual([
      expect.objectContaining({ product: `Overview Cable ${tag}`, stock: 2 }),
    ]);
    expect(o.recentOrders.map((r) => r.ref)).toEqual(
      expect.arrayContaining([first, second]),
    );
    expect(o.recentOrders.find((r) => r.ref === first)?.totalKobo).toBe(
      naira(21_000),
    );

    const month = await overview({ period: '30d' });
    expect(month.daily).toHaveLength(30);
    expect(month.sales.salesKobo).toBe(naira(34_000));
  });

  it('is only for this store’s staff, with a valid period', async () => {
    await api()
      .get('/api/v1/merchant/overview')
      .query({ period: 'forever' })
      .set('Authorization', merchantAuth)
      .expect(400);
    await api().get('/api/v1/merchant/overview').expect(401);
  });
});
