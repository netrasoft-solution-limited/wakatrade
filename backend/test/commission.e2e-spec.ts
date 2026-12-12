/**
 * Commission settings: a platform default, category and store overrides (store
 * beats category beats default), changes now or on a date, and orders keeping
 * the rate they were placed at.
 */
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
import { staffAuth } from './agent-fixtures';

const naira = (n: number) => n * 100;
const rnd = () => String(Math.floor(Math.random() * 1e7)).padStart(7, '0');
const tag = Math.random().toString(36).slice(2, 7);

type Overview = {
  defaultPercent: number;
  rules: {
    id: string;
    scope: string;
    ratePercent: number;
    scheduled: boolean;
    categoryId: string | null;
    store: { slug: string } | null;
  }[];
};

describe('Commission settings', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const api = () => request(app.getHttpServer());
  let admin = '';
  let categoryId = '';
  const shops: Record<
    'a' | 'b',
    { id: string; slug: string; owner: string; variant: string }
  > = {
    a: { id: '', slug: '', owner: '', variant: '' },
    b: { id: '', slug: '', owner: '', variant: '' },
  };

  const setRule = (body: object) =>
    api()
      .post('/api/v1/admin/commission/rules')
      .set('Authorization', admin)
      .send(body);
  const overview = async () =>
    (
      await api()
        .get('/api/v1/admin/commission')
        .set('Authorization', admin)
        .expect(200)
    ).body as Overview;

  /** Places and pays a one-item order from a shop; returns the item's rate. */
  async function rateOnNewOrder(shop: 'a' | 'b') {
    const u = await app
      .get(UsersService)
      .customerForVerifiedPhone(`+234805${rnd()}`, 'Rate Buyer');
    const auth = `Bearer ${(await app.get(SessionService).create(u.id, 'sms_otp')).token}`;
    await api()
      .post('/api/v1/cart/items')
      .set('Authorization', auth)
      .send({ variantId: shops[shop].variant, qty: 1 })
      .expect(200);
    const o = await api()
      .post('/api/v1/checkout/orders')
      .set('Authorization', auth)
      .send({
        idempotencyKey: randomUUID(),
        contactName: 'Rate Buyer',
        address: { state: 'Lagos', area: 'Yaba', line: '1 Road' },
        paymentMethod: 'CARD',
        whatsappUpdates: false,
        expectedTotalKobo: naira(11_000),
      })
      .expect(201);
    const ref = (o.body as { ref: string }).ref;
    const item = await prisma.orderItem.findFirstOrThrow({
      where: { merchantOrder: { order: { ref } } },
    });
    return {
      ref,
      bps: item.commissionRateBps,
      commission: Number(item.commissionKobo),
    };
  }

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
    admin = await staffAuth(app, 'ADMIN');
    // Its own category, so changing its rate can't affect other tests.
    categoryId = (
      await prisma.category.create({
        data: { slug: `rates-${tag}`, name: `Rates ${tag}` },
      })
    ).id;
    for (const key of ['a', 'b'] as const) {
      const m = await prisma.merchant.create({
        data: {
          slug: `rates-${key}-${tag}`,
          name: `Rates ${key} ${tag}`,
          city: 'Lagos',
          state: 'Lagos',
          status: 'APPROVED',
          verifiedAt: new Date(),
          deliveryRates: {
            create: [
              {
                state: 'Lagos',
                feeKobo: BigInt(naira(1000)),
                etaText: '1 day',
              },
            ],
          },
        },
      });
      const p = await prisma.product.create({
        data: {
          merchantId: m.id,
          categoryId,
          name: `Rated item ${key} ${tag}`,
          status: 'PUBLISHED',
        },
      });
      const v = await prisma.variant.create({
        data: {
          productId: p.id,
          merchantId: m.id,
          sku: `RT-${rnd()}`,
          name: 'Default',
          priceKobo: BigInt(naira(10_000)),
          stock: 50,
        },
      });
      const owner = await prisma.user.create({
        data: {
          name: `Rates owner ${key}`,
          email: `rates-${key}-${tag}@example.test`,
          roles: { create: [{ role: 'MERCHANT' }] },
          memberships: { create: [{ merchantId: m.id, role: 'OWNER' }] },
        },
      });
      shops[key] = {
        id: m.id,
        slug: m.slug,
        variant: v.id,
        owner: `Bearer ${(await app.get(SessionService).create(owner.id, 'password')).token}`,
      };
    }
  });

  afterAll(async () => {
    await prisma.product.updateMany({
      where: { merchantId: { in: [shops.a.id, shops.b.id] } },
      data: { status: 'ARCHIVED' },
    });
    await app.close();
  });

  it('uses the platform default when nothing more specific applies', async () => {
    const o = await overview();
    const r = await rateOnNewOrder('a');
    expect(r.bps).toBe(Math.round(o.defaultPercent * 100));
  });

  it('category beats default, store beats category; orders keep the rate they were placed at', async () => {
    await setRule({
      scope: 'category',
      categoryId,
      ratePercent: 12.5,
      note: 'Test category rate',
    }).expect(201);
    expect((await rateOnNewOrder('b')).bps).toBe(1250);

    await setRule({
      scope: 'store',
      merchantSlug: shops.a.slug,
      ratePercent: 3,
      note: 'Launch deal for this store',
    }).expect(201);
    const placed = await rateOnNewOrder('a');
    expect(placed).toMatchObject({ bps: 300, commission: naira(300) }); // 3% of ₦10,000
    expect((await rateOnNewOrder('b')).bps).toBe(1250); // other store unaffected

    const mine = (
      await api()
        .get('/api/v1/merchant/commission')
        .set('Authorization', shops.a.owner)
        .expect(200)
    ).body as {
      ratePercent: number;
      storeRate: boolean;
      categories: unknown[];
    };
    expect(mine).toMatchObject({
      ratePercent: 3,
      storeRate: true,
      categories: [],
    });
    const theirs = (
      await api()
        .get('/api/v1/merchant/commission')
        .set('Authorization', shops.b.owner)
        .expect(200)
    ).body as {
      storeRate: boolean;
      categories: { category: string; ratePercent: number }[];
    };
    expect(theirs.storeRate).toBe(false);
    expect(theirs.categories).toContainEqual({
      category: `Rates ${tag}`,
      ratePercent: 12.5,
    });

    // A later change doesn't touch the earlier order.
    await setRule({
      scope: 'store',
      merchantSlug: shops.a.slug,
      ratePercent: 5,
      note: 'Deal ended',
    }).expect(201);
    expect((await rateOnNewOrder('a')).bps).toBe(500);
    const earlier = await prisma.orderItem.findFirstOrThrow({
      where: { merchantOrder: { order: { ref: placed.ref } } },
    });
    expect(earlier.commissionRateBps).toBe(300);

    // Only one rule per scope is in force.
    const storeRules = (await overview()).rules.filter(
      (r) => r.store?.slug === shops.a.slug,
    );
    expect(storeRules).toHaveLength(1);

    // Removing the store rate falls back to the category rate.
    await api()
      .post(`/api/v1/admin/commission/rules/${storeRules[0].id}/remove`)
      .set('Authorization', admin)
      .send({ note: 'Back to the normal rate' })
      .expect(200);
    expect((await rateOnNewOrder('a')).bps).toBe(1250);
    // …and the seller's own view agrees once the store rate has ended.
    const after = (
      await api()
        .get('/api/v1/merchant/commission')
        .set('Authorization', shops.a.owner)
        .expect(200)
    ).body as { storeRate: boolean; categories: { ratePercent: number }[] };
    expect(after.storeRate).toBe(false);
    expect(after.categories).toContainEqual(
      expect.objectContaining({ ratePercent: 12.5 }),
    );
    expect(
      await prisma.auditLog.count({
        where: {
          action: { in: ['commission.set', 'commission.removed'] },
          actor: { roles: { some: { role: 'ADMIN' } } },
        },
      }),
    ).toBeGreaterThan(0);
  });

  it('schedules a default change for later without affecting today', async () => {
    const before = (await overview()).defaultPercent;
    const later = new Date(Date.now() + 7 * 86_400_000).toISOString();
    await setRule({
      scope: 'default',
      ratePercent: 9,
      effectiveFrom: later,
      note: 'New rate from next week',
    }).expect(201);
    const o = await overview();
    expect(o.defaultPercent).toBe(before);
    expect(o.rules).toContainEqual(
      expect.objectContaining({
        scope: 'default',
        ratePercent: 9,
        scheduled: true,
      }),
    );
    // Setting the default again (now) replaces the scheduled change.
    await setRule({
      scope: 'default',
      ratePercent: before,
      note: 'Keep the current rate after all',
    }).expect(201);
    const after = await overview();
    expect(after.defaultPercent).toBe(before);
    expect(after.rules.filter((r) => r.scope === 'default')).toHaveLength(1);
  });

  it('checks the input and who is asking', async () => {
    await setRule({
      scope: 'default',
      ratePercent: 60,
      note: 'Too high on purpose',
    }).expect(400);
    await setRule({
      scope: 'default',
      ratePercent: 8.123,
      note: 'Too precise on purpose',
    }).expect(400);
    await setRule({
      scope: 'default',
      ratePercent: 8,
      effectiveFrom: '2020-01-01T00:00:00Z',
      note: 'In the past',
    }).expect(400);
    await setRule({
      scope: 'store',
      merchantSlug: 'no-such-store-xyz',
      ratePercent: 5,
      note: 'Unknown store',
    }).expect(400);
    await setRule({
      scope: 'category',
      ratePercent: 5,
      note: 'Missing category',
    }).expect(400);
    await setRule({ scope: 'default', ratePercent: 8, note: 'x' }).expect(400);
    const def = (await overview()).rules.find(
      (r) => r.scope === 'default' && !r.scheduled,
    )!;
    await api()
      .post(`/api/v1/admin/commission/rules/${def.id}/remove`)
      .set('Authorization', admin)
      .send({ note: 'Trying to remove default' })
      .expect(400);
    await api()
      .get('/api/v1/admin/commission')
      .set('Authorization', shops.a.owner)
      .expect(403);
  });
});
