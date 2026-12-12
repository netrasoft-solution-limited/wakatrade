/** Seller Centre notifications: created by real events, per-person read state, owners-only kinds. */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { SessionService } from '../src/auth/session.service';
import { UsersService } from '../src/auth/users.service';
import { AcceptanceDeadlineService } from '../src/fulfilment/acceptance-deadline.service';
import { sweepUntil } from './sweep-helpers';
import { configureApp } from '../src/main';
import { PrismaService } from '../src/prisma/prisma.service';
import { RedisService } from '../src/redis/redis.service';

const naira = (n: number) => n * 100;
const rnd = () => String(Math.floor(Math.random() * 1e7)).padStart(7, '0');
const tag = Math.random().toString(36).slice(2, 7);

type Item = {
  id: string;
  kind: string;
  title: string;
  link: string | null;
  read: boolean;
};
type Feed = { unread: number; items: Item[]; nextBefore: string | null };

describe('Merchant notifications', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const api = () => request(app.getHttpServer());
  const s = {
    id: '',
    slug: '',
    variant: '',
    productId: '',
    owner: '',
    staff: '',
  };
  let admin = '';

  async function staffSession(role: 'OWNER' | 'STAFF' | 'ADMIN') {
    const u = await prisma.user.create({
      data: {
        name: `${role} ${tag}`,
        email: `${role.toLowerCase()}-${rnd()}-${tag}@example.test`,
        emailVerifiedAt: new Date(),
        roles: { create: [{ role: role === 'ADMIN' ? 'ADMIN' : 'MERCHANT' }] },
        ...(role === 'ADMIN'
          ? {}
          : { memberships: { create: [{ merchantId: s.id, role }] } }),
      },
    });
    const { token } = await app.get(SessionService).create(u.id, 'password');
    return `Bearer ${token}`;
  }

  async function paidOrder(qty: number) {
    const u = await app
      .get(UsersService)
      .customerForVerifiedPhone(`+234803${rnd()}`, 'Notif Buyer');
    const { token } = await app.get(SessionService).create(u.id, 'sms_otp');
    const auth = `Bearer ${token}`;
    await api()
      .post('/api/v1/cart/items')
      .set('Authorization', auth)
      .send({ variantId: s.variant, qty })
      .expect(200);
    const o = await api()
      .post('/api/v1/checkout/orders')
      .set('Authorization', auth)
      .send({
        idempotencyKey: randomUUID(),
        contactName: 'Notif Buyer',
        address: { state: 'Lagos', area: 'Yaba', line: '1 Road' },
        paymentMethod: 'CARD',
        whatsappUpdates: false,
        expectedTotalKobo: naira(2_000 * qty + 1_000),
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

  const feed = async (auth: string, query: Record<string, string> = {}) =>
    (
      await api()
        .get('/api/v1/merchant/notifications')
        .query(query)
        .set('Authorization', auth)
        .expect(200)
    ).body as Feed;
  const count = async (auth: string) =>
    (
      (
        await api()
          .get('/api/v1/merchant/notifications/unread-count')
          .set('Authorization', auth)
          .expect(200)
      ).body as { unread: number }
    ).unread;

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
        slug: `notif-${tag}`,
        name: `Notif Shop ${tag}`,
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
        name: `Notif Speaker ${tag}`,
        status: 'PUBLISHED',
        lowStockAt: 5,
      },
    });
    const v = await prisma.variant.create({
      data: {
        productId: p.id,
        merchantId: m.id,
        sku: `NO-${rnd()}-${tag}`,
        name: 'Default',
        priceKobo: BigInt(naira(2_000)),
        stock: 7,
      },
    });
    Object.assign(s, {
      id: m.id,
      slug: m.slug,
      variant: v.id,
      productId: p.id,
    });
    s.owner = await staffSession('OWNER');
    s.staff = await staffSession('STAFF');
    admin = await staffSession('ADMIN');
  });

  afterAll(async () => {
    await prisma.product.updateMany({
      where: { merchantId: s.id },
      data: { status: 'ARCHIVED' },
    });
    await app.close();
  });

  it('notifies every team member of a new paid order, and of low stock once a day', async () => {
    expect(await count(s.owner)).toBe(0);
    const first = await paidOrder(2); // 7 → 5: at the low-stock level
    const owner = await feed(s.owner);
    expect(owner.items.map((i) => [i.kind, i.link])).toEqual([
      ['low_stock', `/merchant/products/${s.productId}/edit`],
      ['order_new', `/merchant/orders/${first}`],
    ]);
    expect(owner.items[0].title).toBe(`Running low: Notif Speaker ${tag}`);
    expect(owner.items[1].title).toMatch(
      new RegExp(`^New order ${first} · ₦5,000$`),
    );
    expect(await count(s.staff)).toBe(2); // staff get them too

    await paidOrder(1); // 5 → 4: still low, but already told today
    expect((await feed(s.owner)).items.map((i) => i.kind)).toEqual([
      'order_new',
      'low_stock',
      'order_new',
    ]);
  });

  it('keeps read state per person and only for your own notifications', async () => {
    const mine = await feed(s.owner);
    expect(mine.unread).toBe(3);
    await api()
      .post(`/api/v1/merchant/notifications/${mine.items[0].id}/read`)
      .set('Authorization', s.owner)
      .expect(204);
    expect(await count(s.owner)).toBe(2);
    expect(await count(s.staff)).toBe(3); // staff's copy untouched

    // Someone else's id does nothing.
    await api()
      .post(`/api/v1/merchant/notifications/${mine.items[1].id}/read`)
      .set('Authorization', s.staff)
      .expect(204);
    expect(await count(s.owner)).toBe(2);

    expect((await feed(s.owner, { unread: 'true' })).items).toHaveLength(2);
    await api()
      .post('/api/v1/merchant/notifications/read-all')
      .set('Authorization', s.owner)
      .expect(200);
    expect(await count(s.owner)).toBe(0);
    expect((await feed(s.owner)).items.every((i) => i.read)).toBe(true);

    // Older pages.
    const page = await feed(s.staff, {
      before: new Date(Date.now() + 1000).toISOString(),
    });
    expect(page.items).toHaveLength(3);
    expect(page.nextBefore).toBeNull();
  });

  it('notifies about deadlines, timeouts, listing decisions, and (owners only) payout changes', async () => {
    const ref = await paidOrder(1);
    const sweep = app.get(AcceptanceDeadlineService);
    await prisma.merchantOrder.update({
      where: { ref },
      data: { acceptBy: new Date(Date.now() + 30 * 60_000) },
    });
    await sweepUntil(() => sweep.sendReminders(), ref);
    await prisma.merchantOrder.update({
      where: { ref },
      data: { acceptBy: new Date(Date.now() - 1000) },
    });
    await sweepUntil(async () => (await sweep.sweep()).cancelled, ref);

    // A listing approved by an admin.
    const draft = await prisma.product.create({
      data: {
        merchantId: s.id,
        categoryId: (
          await prisma.category.findUniqueOrThrow({ where: { slug: 'audio' } })
        ).id,
        name: `Notif New Listing ${tag}`,
        description: 'A brand new listing waiting for review today.',
        status: 'PENDING_REVIEW',
        submittedAt: new Date(),
        images: {
          create: [
            { url: '/c62286a3-76c0-4a86-840c-b46ccf204556.jpg', position: 0 },
          ],
        },
        variants: {
          create: [
            {
              merchantId: s.id,
              sku: `NL-${rnd()}-${tag.toUpperCase()}`,
              name: 'Default',
              priceKobo: BigInt(naira(3_000)),
              stock: 3,
            },
          ],
        },
      },
    });
    const review = await api()
      .get(`/api/v1/admin/moderation/products/${draft.id}`)
      .set('Authorization', admin)
      .expect(200);
    await api()
      .post(`/api/v1/admin/moderation/products/${draft.id}/approve`)
      .set('Authorization', admin)
      .send({
        version: (review.body as { review: { version: number } }).review
          .version,
      })
      .expect(200);

    // Payout account: owners only.
    await api()
      .put('/api/v1/merchant/settings/payout')
      .set('Authorization', s.owner)
      .send({ bankCode: '058', accountNumber: '0123456789' })
      .expect(200);

    const kinds = (await feed(s.owner)).items.map((i) => i.kind);
    expect(kinds).toEqual(
      expect.arrayContaining([
        'order_reminder',
        'order_cancelled',
        'listing_approved',
        'payout_changed',
      ]),
    );
    const staffKinds = (await feed(s.staff)).items.map((i) => i.kind);
    expect(staffKinds).toEqual(
      expect.arrayContaining([
        'order_reminder',
        'order_cancelled',
        'listing_approved',
      ]),
    );
    expect(staffKinds).not.toContain('payout_changed');
    await api()
      .get('/api/v1/merchant/notifications')
      .query({ before: 'yesterday' })
      .set('Authorization', s.owner)
      .expect(400);
  });
});
