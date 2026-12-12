/** Reviews: verified buyers after delivery, store replies and reports, admin moderation, ratings in the catalogue. */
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

type OrderReviews = {
  stores: {
    subRef: string;
    canReview: boolean;
    reason: string | null;
    products: {
      productId: string;
      review: { rating: number; reply: string | null } | null;
    }[];
  }[];
};
type Public = {
  average: number | null;
  count: number;
  distribution: Record<string, number>;
  items: {
    name: string;
    rating: number;
    body: string;
    reply: { body: string; store: string } | null;
  }[];
};

describe('Reviews', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const api = () => request(app.getHttpServer());
  const s = {
    id: '',
    a: '',
    b: '',
    productA: '',
    productB: '',
    auth: '',
    other: '',
    admin: '',
  };
  let ada = { id: '', phone: '', auth: '' };
  let orderRef = '';
  let subRef = '';

  async function customer(name: string) {
    const phone = `+234809${rnd()}`;
    const u = await app.get(UsersService).customerForVerifiedPhone(phone, name);
    const { token } = await app.get(SessionService).create(u.id, 'sms_otp');
    return { id: u.id, phone, auth: `Bearer ${token}` };
  }

  async function paidOrder(c: { auth: string }, name: string) {
    for (const v of [s.a, s.b])
      await api()
        .post('/api/v1/cart/items')
        .set('Authorization', c.auth)
        .send({ variantId: v, qty: 1 })
        .expect(200);
    const o = await api()
      .post('/api/v1/checkout/orders')
      .set('Authorization', c.auth)
      .send({
        idempotencyKey: randomUUID(),
        contactName: name,
        address: { state: 'Lagos', area: 'Ikoyi', line: '5 Bourdillon Road' },
        paymentMethod: 'CARD',
        whatsappUpdates: true,
        expectedTotalKobo: naira(9_000),
      })
      .expect(201);
    const ref = (o.body as { ref: string }).ref;
    const init = await api()
      .post(`/api/v1/orders/${ref}/payments`)
      .set('Authorization', c.auth)
      .expect(201);
    await api()
      .post(
        `/api/v1/dev/payments/sandbox/${(init.body as { reference: string }).reference}`,
      )
      .send({ outcome: 'success' })
      .expect(200);
    return ref;
  }

  const act = (sub: string, action: string, body: object = {}) =>
    api()
      .post(`/api/v1/merchant/orders/${sub}/${action}`)
      .set('Authorization', s.auth)
      .send(body)
      .expect(200);
  const review = (c: { auth: string }, body: object, ref = orderRef) =>
    api()
      .put(`/api/v1/orders/${ref}/reviews`)
      .set('Authorization', c.auth)
      .send(body);
  const publicReviews = async (productId: string) =>
    (await api().get(`/api/v1/products/${productId}/reviews`).expect(200))
      .body as Public;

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

    const shop = async (slug: string) =>
      prisma.merchant.create({
        data: {
          slug: `${slug}-${tag}`,
          name: `${slug} ${tag}`,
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
    const staff = async (
      merchantId: string | null,
      role: 'MERCHANT' | 'ADMIN',
    ) => {
      const u = await prisma.user.create({
        data: {
          name: `${role} ${tag}`,
          email: `rev-${rnd()}-${tag}@example.test`,
          emailVerifiedAt: new Date(),
          roles: { create: [{ role }] },
          ...(merchantId
            ? { memberships: { create: [{ merchantId, role: 'OWNER' }] } }
            : {}),
        },
      });
      return `Bearer ${(await app.get(SessionService).create(u.id, 'password')).token}`;
    };
    const m = await shop('rev-shop');
    const other = await shop('rev-other');
    const audio = await prisma.category.findUniqueOrThrow({
      where: { slug: 'audio' },
    });
    const product = async (name: string, price: number) => {
      const p = await prisma.product.create({
        data: {
          merchantId: m.id,
          categoryId: audio.id,
          name: `${name} ${tag}`,
          status: 'PUBLISHED',
        },
      });
      const v = await prisma.variant.create({
        data: {
          productId: p.id,
          merchantId: m.id,
          sku: `RV-${rnd()}-${tag}`,
          name: 'Default',
          priceKobo: BigInt(naira(price)),
          stock: 50,
        },
      });
      return { p: p.id, v: v.id };
    };
    const a = await product('Review Speaker', 5_000);
    const b = await product('Review Cable', 3_000);
    Object.assign(s, {
      id: m.id,
      a: a.v,
      b: b.v,
      productA: a.p,
      productB: b.p,
      auth: await staff(m.id, 'MERCHANT'),
      other: await staff(other.id, 'MERCHANT'),
      admin: await staff(null, 'ADMIN'),
    });
    ada = await customer('Ada Okafor');
    orderRef = await paidOrder(ada, 'Ada Okafor');
    subRef = `${orderRef}-A`;
  });

  afterAll(async () => {
    await prisma.product.updateMany({
      where: { merchantId: s.id },
      data: { status: 'ARCHIVED' },
    });
    await app.close();
  });

  it('opens reviews only after delivery, to the buyer, for products on the order', async () => {
    const before = (
      await api()
        .get(`/api/v1/orders/${orderRef}/reviews`)
        .set('Authorization', ada.auth)
        .expect(200)
    ).body as OrderReviews;
    expect(before.stores[0]).toMatchObject({ subRef, canReview: false });
    expect(before.stores[0].products).toHaveLength(2);
    await review(ada, { subRef, productId: s.productA, rating: 5 }).expect(403);

    await act(subRef, 'accept');
    await act(subRef, 'dispatch', { courier: 'GIG Logistics' });
    await act(subRef, 'deliver');

    await review(ada, { subRef, productId: s.productA, rating: 6 }).expect(400);
    await review(ada, { subRef, productId: randomUUID(), rating: 5 }).expect(
      404,
    );
    const stranger = await customer('Stranger Danger');
    await review(stranger, { subRef, productId: s.productA, rating: 1 }).expect(
      404,
    );

    await review(ada, {
      subRef,
      productId: s.productA,
      rating: 5,
      body: 'Loud and clear, great bass.',
    }).expect(200);
    await review(ada, {
      subRef,
      productId: s.productA,
      rating: 4,
      body: 'Loud and clear. Battery could be better.',
    }).expect(200);
    // One alert for the store, not one per edit.
    expect(
      await prisma.notification.count({
        where: { merchantId: s.id, kind: 'review_new' },
      }),
    ).toBe(1);

    const pub = await publicReviews(s.productA);
    expect(pub).toMatchObject({
      average: 4,
      count: 1,
      distribution: { 5: 0, 4: 1, 3: 0, 2: 0, 1: 0 },
    });
    expect(pub.items[0]).toMatchObject({
      name: 'Ada O.',
      rating: 4,
      body: 'Loud and clear. Battery could be better.',
      reply: null,
    });
    expect(JSON.stringify(pub)).not.toContain(ada.phone);

    // Ratings in the catalogue: the reviewed product has one, the other doesn't.
    const list = (
      await api()
        .get('/api/v1/products')
        .query({ q: `Review ${tag}` })
        .expect(200)
    ).body as {
      items: {
        id: string;
        rating: { average: number; count: number } | null;
      }[];
    };
    expect(list.items.find((i) => i.id === s.productA)?.rating).toEqual({
      average: 4,
      count: 1,
    });
    expect(list.items.find((i) => i.id === s.productB)?.rating).toBeNull();
    expect(
      (
        (await api().get(`/api/v1/products/${s.productA}`).expect(200))
          .body as { rating: unknown }
      ).rating,
    ).toEqual({ average: 4, count: 1 });
  });

  it('lets the store reply publicly (customer told on WhatsApp) and report abuse', async () => {
    const mine = (
      await api()
        .get('/api/v1/merchant/reviews')
        .set('Authorization', s.auth)
        .expect(200)
    ).body as {
      summary: { average: number; count: number; unreplied: number };
      items: { id: string }[];
    };
    expect(mine.summary).toMatchObject({ average: 4, count: 1, unreplied: 1 });
    const id = mine.items[0].id;

    await api()
      .put(`/api/v1/merchant/reviews/${id}/reply`)
      .set('Authorization', s.other)
      .send({ text: 'Not my review' })
      .expect(404);
    await api()
      .put(`/api/v1/merchant/reviews/${id}/reply`)
      .set('Authorization', s.auth)
      .send({ text: 'Thanks Ada! Charge it fully on first use.' })
      .expect(200);
    const wa = (
      await api()
        .get('/api/v1/dev/whatsapp/messages')
        .query({ phone: ada.phone })
        .expect(200)
    ).body as { body: { text?: string } }[];
    expect(wa[0].body.text).toContain('replied to your review');
    expect((await publicReviews(s.productA)).items[0].reply).toMatchObject({
      body: 'Thanks Ada! Charge it fully on first use.',
      store: `rev-shop ${tag}`,
    });
    const after = (
      await api()
        .get('/api/v1/merchant/reviews')
        .query({ filter: 'unreplied' })
        .set('Authorization', s.auth)
        .expect(200)
    ).body as { items: unknown[] };
    expect(after.items).toEqual([]);

    await api()
      .post(`/api/v1/merchant/reviews/${id}/report`)
      .set('Authorization', s.auth)
      .send({ reason: 'Customer never used it properly' })
      .expect(200);
    const reported = (
      await api()
        .get('/api/v1/admin/reviews')
        .set('Authorization', s.admin)
        .expect(200)
    ).body as { id: string; reportReason: string }[];
    expect(reported.find((r) => r.id === id)?.reportReason).toBe(
      'Customer never used it properly',
    );
    await api()
      .get('/api/v1/admin/reviews')
      .set('Authorization', s.auth)
      .expect(403);
  });

  it('admins hide and restore reported reviews; hidden ones are not shown, counted or editable', async () => {
    const id = (
      await prisma.review.findFirstOrThrow({ where: { merchantId: s.id } })
    ).id;
    await api()
      .post(`/api/v1/admin/reviews/${id}/moderate`)
      .set('Authorization', s.admin)
      .send({ action: 'hide', note: 'Abusive language' })
      .expect(200);
    expect((await publicReviews(s.productA)).count).toBe(0);
    expect(
      (
        (await api().get(`/api/v1/products/${s.productA}`).expect(200))
          .body as { rating: unknown }
      ).rating,
    ).toBeNull();
    await review(ada, { subRef, productId: s.productA, rating: 5 }).expect(409);

    await api()
      .post(`/api/v1/admin/reviews/${id}/moderate`)
      .set('Authorization', s.admin)
      .send({ action: 'restore', note: 'On review, it was fair' })
      .expect(200);
    expect((await publicReviews(s.productA)).count).toBe(1);
    const audit = await prisma.auditLog.findMany({
      where: { targetType: 'Review', targetId: id },
      orderBy: { createdAt: 'asc' },
    });
    expect(audit.map((a) => a.action)).toEqual([
      'review.hidden',
      'review.restored',
    ]);
  });

  it('closes reviews 60 days after delivery', async () => {
    await prisma.merchantOrder.update({
      where: { ref: subRef },
      data: { deliveredAt: new Date(Date.now() - 61 * 86_400_000) },
    });
    const r = await review(ada, {
      subRef,
      productId: s.productB,
      rating: 3,
    }).expect(403);
    expect((r.body as { message: string }).message).toContain('60 days');
  });
});
