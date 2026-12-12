/** Seller Centre → Shipments: tabs by delivery stage, inline actions, courier performance. */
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

type Shipment = {
  ref: string;
  method: string;
  customer: { name: string; phone: string | null; area: string };
  courier: string | null;
  trackingRef: string | null;
  failedAttempts: number;
  lastFailureNote: string | null;
  actions: string[];
};
type Result = {
  counts: Record<string, number>;
  items: Shipment[];
  couriers: {
    courier: string;
    shipments: number;
    delivered: number;
    deliveredRate: number;
    failedAttempts: number;
    averageHours: number | null;
  }[];
};

describe('Merchant shipments', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const api = () => request(app.getHttpServer());
  let shop = { id: '', slug: '', variant: '', auth: '' };
  const refs: Record<string, string> = {};

  async function order(name: string, method: 'DELIVERY' | 'PICKUP') {
    const u = await app
      .get(UsersService)
      .customerForVerifiedPhone(`+234809${rnd()}`, name);
    const { token } = await app.get(SessionService).create(u.id, 'sms_otp');
    const auth = `Bearer ${token}`;
    await api()
      .post('/api/v1/cart/items')
      .set('Authorization', auth)
      .send({ variantId: shop.variant, qty: 1 })
      .expect(200);
    const o = await api()
      .post('/api/v1/checkout/orders')
      .set('Authorization', auth)
      .send({
        idempotencyKey: randomUUID(),
        contactName: name,
        address: { state: 'Lagos', area: 'Ikeja', line: '3 Allen Avenue' },
        methods: { [shop.slug]: method },
        paymentMethod: 'CARD',
        whatsappUpdates: false,
        expectedTotalKobo: naira(method === 'DELIVERY' ? 6_000 : 5_000),
      })
      .expect(201);
    const ref = (o.body as { ref: string }).ref;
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

  const act = (ref: string, action: string, body: object = {}) =>
    api()
      .post(`/api/v1/merchant/orders/${ref}/${action}`)
      .set('Authorization', shop.auth)
      .send(body)
      .expect(200);
  const shipments = async (query: Record<string, string> = {}) =>
    (
      await api()
        .get('/api/v1/merchant/shipments')
        .query(query)
        .set('Authorization', shop.auth)
        .expect(200)
    ).body as Result;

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

    const m = await prisma.merchant.create({
      data: {
        slug: `ship-${tag}`,
        name: `Ship Shop ${tag}`,
        city: 'Lagos',
        state: 'Lagos',
        status: 'APPROVED',
        verifiedAt: new Date(),
        pickupAddress: '1 Pickup Lane, Ikeja',
        deliveryRates: {
          create: [
            {
              state: 'Lagos',
              feeKobo: BigInt(naira(1000)),
              etaText: '1–2 days',
            },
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
        name: `Ship Item ${tag}`,
        status: 'PUBLISHED',
      },
    });
    const v = await prisma.variant.create({
      data: {
        productId: p.id,
        merchantId: m.id,
        sku: `SH-${rnd()}-${tag}`,
        name: 'Default',
        priceKobo: BigInt(naira(5_000)),
        stock: 100,
      },
    });
    const owner = await prisma.user.create({
      data: {
        name: 'Ship Owner',
        email: `ship-${tag}@example.test`,
        emailVerifiedAt: new Date(),
        roles: { create: [{ role: 'MERCHANT' }] },
        memberships: { create: [{ merchantId: m.id, role: 'OWNER' }] },
      },
    });
    const { token } = await app
      .get(SessionService)
      .create(owner.id, 'password');
    shop = { id: m.id, slug: m.slug, variant: v.id, auth: `Bearer ${token}` };

    refs.waiting = await order('Ada Waiting', 'DELIVERY'); // accepted, not sent
    refs.sent = await order('Bayo Sent', 'DELIVERY'); // in transit, then delivered
    refs.failed = await order('Chi Failed', 'DELIVERY'); // a failed attempt
    refs.pickup = await order('Dele Pickup', 'PICKUP');
    refs.pending = await order('Efe Pending', 'DELIVERY'); // not accepted: no shipment yet

    for (const r of ['waiting', 'sent', 'failed', 'pickup'])
      await act(refs[r], 'accept');
    await act(refs.sent, 'dispatch', {
      courier: 'GIG Logistics',
      trackingRef: `GIG-${tag}`,
    });
    await act(refs.failed, 'dispatch', {
      courier: 'gig logistics',
      trackingRef: `GIG2-${tag}`,
    });
    await act(refs.failed, 'failed-attempt', { note: 'Customer not home' });
  });

  afterAll(async () => {
    await prisma.product.updateMany({
      where: { merchantId: shop.id },
      data: { status: 'ARCHIVED' },
    });
    await app.close();
  });

  it('sorts accepted orders into delivery stages, with the next actions', async () => {
    const d = await shipments();
    expect(d.counts).toEqual({
      dispatch: 1,
      transit: 1,
      problems: 1,
      pickup: 1,
      delivered: 0,
    });
    expect(d.items.map((s) => s.ref)).toEqual([refs.waiting]);
    expect(d.items[0].actions).toEqual(
      expect.arrayContaining(['prepare', 'dispatch']),
    );
    expect(d.items[0].customer.phone).not.toBeNull(); // accepted: the rider can call

    const transit = await shipments({ tab: 'transit' });
    expect(transit.items[0]).toMatchObject({
      ref: refs.sent,
      courier: 'GIG Logistics',
      trackingRef: `GIG-${tag}`,
    });
    expect(transit.items[0].actions).toEqual(
      expect.arrayContaining(['deliver', 'failed_attempt']),
    );

    const problems = await shipments({ tab: 'problems' });
    expect(problems.items[0]).toMatchObject({
      ref: refs.failed,
      failedAttempts: 1,
      lastFailureNote: 'Customer not home',
    });
    expect(problems.items[0].actions).toContain('retry_delivery');

    const pickup = await shipments({ tab: 'pickup' });
    expect(pickup.items[0]).toMatchObject({
      ref: refs.pickup,
      method: 'PICKUP',
    });
    expect(pickup.items[0].actions).toContain('ready');

    // Not accepted yet: not a shipment anywhere.
    const all = await Promise.all(
      ['dispatch', 'transit', 'problems', 'pickup', 'delivered'].map((t) =>
        shipments({ tab: t }),
      ),
    );
    expect(all.flatMap((r) => r.items.map((s) => s.ref))).not.toContain(
      refs.pending,
    );
  });

  it('finds shipments by tracking number and tracks courier performance', async () => {
    expect(
      (await shipments({ tab: 'transit', q: `gig-${tag}` })).items.map(
        (s) => s.ref,
      ),
    ).toEqual([refs.sent]);
    await act(refs.sent, 'deliver');

    const d = await shipments({ tab: 'delivered' });
    expect(d.counts.delivered).toBe(1);
    expect(d.items[0]).toMatchObject({ ref: refs.sent });
    expect(d.items[0].customer.phone).toBeNull(); // delivered: no longer needed
    // Both spellings are the same courier.
    expect(d.couriers).toEqual([
      expect.objectContaining({
        courier: 'GIG Logistics',
        shipments: 2,
        delivered: 1,
        deliveredRate: 50,
        failedAttempts: 1,
      }),
    ]);
    expect(d.couriers[0].averageHours).not.toBeNull();
    await api()
      .get('/api/v1/merchant/shipments')
      .query({ tab: 'lost' })
      .set('Authorization', shop.auth)
      .expect(400);
  });
});
