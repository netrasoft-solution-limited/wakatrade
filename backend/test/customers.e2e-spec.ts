/** Seller Centre → Customers: built from the store's own paid orders, with phone privacy. */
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

type Customer = {
  id: string;
  name: string;
  phone: string | null;
  orders: number;
  spentKobo: number;
  ordersOnWhatsApp: number;
};
type List = {
  summary: {
    customers: number;
    repeatCustomers: number;
    repeatRate: number;
    newLast30Days: number;
  };
  total: number;
  items: Customer[];
};

describe('Merchant customers', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const api = () => request(app.getHttpServer());
  const ids = { shop: '', other: '', item: '', otherItem: '' };
  const auth = { shop: '', other: '' };
  const buyers: Record<string, { id: string; phone: string; auth: string }> =
    {};

  async function shop(slug: string) {
    const m = await prisma.merchant.create({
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
    const audio = await prisma.category.findUniqueOrThrow({
      where: { slug: 'audio' },
    });
    const p = await prisma.product.create({
      data: {
        merchantId: m.id,
        categoryId: audio.id,
        name: `Customer Fixture ${slug} ${tag}`,
        status: 'PUBLISHED',
      },
    });
    const v = await prisma.variant.create({
      data: {
        productId: p.id,
        merchantId: m.id,
        sku: `CU-${rnd()}-${tag}`,
        name: 'Default',
        priceKobo: BigInt(naira(5_000)),
        stock: 100,
      },
    });
    const owner = await prisma.user.create({
      data: {
        name: `Owner ${slug}`,
        email: `${slug}-${tag}@example.test`,
        emailVerifiedAt: new Date(),
        roles: { create: [{ role: 'MERCHANT' }] },
        memberships: { create: [{ merchantId: m.id, role: 'OWNER' }] },
      },
    });
    const { token } = await app
      .get(SessionService)
      .create(owner.id, 'password');
    return { id: m.id, variant: v.id, auth: `Bearer ${token}` };
  }

  async function buyer(key: string, name: string) {
    const phone = `+234808${rnd()}`;
    const u = await app.get(UsersService).customerForVerifiedPhone(phone, name);
    const { token } = await app.get(SessionService).create(u.id, 'sms_otp');
    buyers[key] = { id: u.id, phone, auth: `Bearer ${token}` };
  }

  /** Buys qty × ₦5,000 + ₦1,000 delivery and pays; returns the first sub-order ref. */
  async function buy(
    key: string,
    name: string,
    variantId: string,
    qty: number,
  ) {
    const b = buyers[key];
    await api()
      .post('/api/v1/cart/items')
      .set('Authorization', b.auth)
      .send({ variantId, qty })
      .expect(200);
    const order = await api()
      .post('/api/v1/checkout/orders')
      .set('Authorization', b.auth)
      .send({
        idempotencyKey: randomUUID(),
        contactName: name,
        address: { state: 'Lagos', area: 'Surulere', line: '9 Secret Street' },
        paymentMethod: 'CARD',
        whatsappUpdates: false,
        expectedTotalKobo: naira(5_000 * qty + 1_000),
      })
      .expect(201);
    const ref = (order.body as { ref: string }).ref;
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
    return `${ref}-A`;
  }

  const list = async (query: Record<string, string> = {}, who = auth.shop) =>
    (
      await api()
        .get('/api/v1/merchant/customers')
        .query(query)
        .set('Authorization', who)
        .expect(200)
    ).body as List;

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

    const a = await shop('cust-shop');
    const b = await shop('cust-other');
    Object.assign(ids, {
      shop: a.id,
      other: b.id,
      item: a.variant,
      otherItem: b.variant,
    });
    Object.assign(auth, { shop: a.auth, other: b.auth });

    await buyer('amaka', 'Amaka Eze');
    await buyer('bello', 'Bello Musa');
    await buyer('chidi', 'Chidi Obi');
    // Amaka: two orders, one accepted. Bello: one, not yet accepted. Chidi: one, rejected.
    const first = await buy('amaka', 'Amaka Eze', ids.item, 1);
    await buy('amaka', 'Amaka Eze', ids.item, 3);
    await buy('bello', 'Bello Musa', ids.item, 2);
    const rejected = await buy('chidi', 'Chidi Obi', ids.item, 1);
    await buy('bello', 'Bello Musa', ids.otherItem, 1); // another store
    await api()
      .post(`/api/v1/merchant/orders/${first}/accept`)
      .set('Authorization', auth.shop)
      .send({})
      .expect(200);
    await api()
      .post(`/api/v1/merchant/orders/${rejected}/reject`)
      .set('Authorization', auth.shop)
      .send({ reason: 'pricing_error' })
      .expect((r) => expect(r.status).toBeLessThan(300));
  });

  afterAll(async () => {
    await prisma.product.updateMany({
      where: { merchantId: { in: [ids.shop, ids.other] } },
      data: { status: 'ARCHIVED' },
    });
    await app.close();
  });

  it('lists the store’s own customers with spend, and hides phones until an order is accepted', async () => {
    const l = await list({ sort: 'spend' });
    expect(l.summary).toEqual({
      customers: 3,
      repeatCustomers: 1,
      repeatRate: 33,
      newLast30Days: 3,
    });
    expect(l.items.map((c) => [c.name, c.orders, c.spentKobo])).toEqual([
      ['Amaka Eze', 2, naira(6_000 + 16_000)],
      ['Bello Musa', 1, naira(11_000)],
      ['Chidi Obi', 0, 0], // rejected: listed, but nothing counted
    ]);
    const byName = Object.fromEntries(l.items.map((c) => [c.name, c]));
    expect(byName['Amaka Eze'].phone).toBe(buyers.amaka.phone);
    expect(byName['Bello Musa'].phone).toBeNull();
    expect(JSON.stringify(l)).not.toContain('Secret Street'); // never the street address
  });

  it('searches and sorts', async () => {
    expect((await list({ q: 'bello' })).items.map((c) => c.name)).toEqual([
      'Bello Musa',
    ]);
    expect((await list({ q: '%' })).items).toEqual([]); // wildcards are literal
    expect((await list({ sort: 'orders' })).items[0].name).toBe('Amaka Eze');
    await api()
      .get('/api/v1/merchant/customers')
      .query({ sort: 'cheapest' })
      .set('Authorization', auth.shop)
      .expect(400);
  });

  it('shows one customer’s history with this store only', async () => {
    const d = await api()
      .get(`/api/v1/merchant/customers/${buyers.amaka.id}`)
      .set('Authorization', auth.shop)
      .expect(200);
    expect(d.body).toMatchObject({
      name: 'Amaka Eze',
      orders: 2,
      favouriteProducts: [
        { name: `Customer Fixture cust-shop ${tag}`, units: 4 },
      ],
    });
    expect((d.body as { history: unknown[] }).history).toHaveLength(2);

    // Bello bought from the other store too; that store sees only its own order.
    const other = await list({}, auth.other);
    expect(other.items.map((c) => [c.name, c.orders])).toEqual([
      ['Bello Musa', 1],
    ]);
    // A store can't open someone who never bought from it.
    await api()
      .get(`/api/v1/merchant/customers/${buyers.amaka.id}`)
      .set('Authorization', auth.other)
      .expect(404);
    // Customers can't use Seller Centre endpoints.
    await api()
      .get('/api/v1/merchant/customers')
      .set('Authorization', buyers.amaka.auth)
      .expect(403);
  });
});
