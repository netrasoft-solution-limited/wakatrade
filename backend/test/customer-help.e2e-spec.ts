/**
 * Customers after ordering: cancel a store's part before it's accepted (full
 * refund), and "Get help with this order", answered by WakaTrade support.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { SessionService } from '../src/auth/session.service';
import { configureApp } from '../src/main';
import { PrismaService } from '../src/prisma/prisma.service';
import { RedisService } from '../src/redis/redis.service';
import { staffAuth } from './agent-fixtures';

const tag = Math.random().toString(36).slice(2, 7);
const naira = (n: number) => n * 100;

describe('Customer help after ordering', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const api = () => request(app.getHttpServer());
  const shop = { id: '', variant: '', owner: '' };
  const buyer = { id: '', auth: '', email: `help-${tag}@example.test` };
  let admin = '';

  async function customer(email: string) {
    const u = await prisma.user.create({
      data: {
        email,
        name: 'Help Buyer',
        emailVerifiedAt: new Date(),
        roles: { create: [{ role: 'CUSTOMER' }] },
      },
    });
    return {
      id: u.id,
      auth: `Bearer ${(await app.get(SessionService).create(u.id, 'email_code')).token}`,
    };
  }

  async function paidOrder(auth: string) {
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
        contactName: 'Help Buyer',
        contactPhone: '08035550142',
        address: { state: 'Lagos', area: 'Yaba', line: '1 Road' },
        paymentMethod: 'CARD',
        whatsappUpdates: false,
        expectedTotalKobo: naira(6_000),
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
    return { ref, sub: `${ref}-A` };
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
    const m = await prisma.merchant.create({
      data: {
        slug: `help-${tag}`,
        name: `Help Shop ${tag}`,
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
        name: `Help item ${tag}`,
        status: 'PUBLISHED',
      },
    });
    const v = await prisma.variant.create({
      data: {
        productId: p.id,
        merchantId: m.id,
        sku: `HL-${tag}`,
        name: 'Default',
        priceKobo: BigInt(naira(5_000)),
        stock: 10,
      },
    });
    const owner = await prisma.user.create({
      data: {
        name: 'Help Owner',
        email: `help-owner-${tag}@example.test`,
        roles: { create: [{ role: 'MERCHANT' }] },
        memberships: { create: [{ merchantId: m.id, role: 'OWNER' }] },
      },
    });
    Object.assign(shop, {
      id: m.id,
      variant: v.id,
      owner: `Bearer ${(await app.get(SessionService).create(owner.id, 'password')).token}`,
    });
    Object.assign(buyer, await customer(buyer.email));
  });

  afterAll(async () => {
    await prisma.supportCase.updateMany({
      where: { customerId: buyer.id, status: { not: 'RESOLVED' } },
      data: {
        status: 'RESOLVED',
        resolvedAt: new Date(),
        resolutionNote: 'Closed after tests',
      },
    });
    await prisma.product.updateMany({
      where: { merchantId: shop.id },
      data: { status: 'ARCHIVED' },
    });
    await app.close();
  });

  it('lets the customer cancel before the store accepts, with a full refund and stock back', async () => {
    const { ref, sub } = await paidOrder(buyer.auth);
    const before = (
      await prisma.variant.findUniqueOrThrow({ where: { id: shop.variant } })
    ).stock;
    await api()
      .post(`/api/v1/orders/${ref}/cancel`)
      .set('Authorization', buyer.auth)
      .send({ subRef: 'WT-000000-XXXX-A' })
      .expect(400);
    const other = await customer(`other-${tag}@example.test`);
    await api()
      .post(`/api/v1/orders/${ref}/cancel`)
      .set('Authorization', other.auth)
      .send({ subRef: sub })
      .expect(404);

    await api()
      .post(`/api/v1/orders/${ref}/cancel`)
      .set('Authorization', buyer.auth)
      .send({ subRef: sub })
      .expect(200);
    const mo = await prisma.merchantOrder.findUniqueOrThrow({
      where: { ref: sub },
      include: { refunds: true, ledgerEntries: true },
    });
    expect(mo).toMatchObject({
      fulfilmentStatus: 'CANCELLED',
      cancelReason: 'customer_cancelled',
    });
    expect(mo.refunds[0]).toMatchObject({
      amountKobo: BigInt(naira(6_000)),
      reason: 'customer_cancelled',
    });
    expect(
      mo.ledgerEntries
        .filter((e) => e.type === 'SALE' || e.type === 'COMMISSION')
        .every((e) => e.status === 'REVERSED'),
    ).toBe(true);
    expect(
      (await prisma.variant.findUniqueOrThrow({ where: { id: shop.variant } }))
        .stock,
    ).toBe(before + 1);
    expect(
      await prisma.notification.count({
        where: { merchantId: shop.id, kind: 'order_cancelled' },
      }),
    ).toBe(1);
    // Only once.
    await api()
      .post(`/api/v1/orders/${ref}/cancel`)
      .set('Authorization', buyer.auth)
      .send({ subRef: sub })
      .expect(409);
  });

  it('won’t cancel once the store has accepted', async () => {
    const { ref, sub } = await paidOrder(buyer.auth);
    await api()
      .post(`/api/v1/merchant/orders/${sub}/accept`)
      .set('Authorization', shop.owner)
      .expect(200);
    const res = await api()
      .post(`/api/v1/orders/${ref}/cancel`)
      .set('Authorization', buyer.auth)
      .send({ subRef: sub })
      .expect(409);
    expect((res.body as { message: string }).message).toContain(
      'Get help with this order',
    );
  });

  it('opens a help request about an order, answered by support, by email to the customer', async () => {
    const { ref } = await paidOrder(buyer.auth);
    await api()
      .post('/api/v1/support/cases')
      .set('Authorization', buyer.auth)
      .send({ orderRef: ref, problem: 'damaged', body: 'short' })
      .expect(400);
    const opened = await api()
      .post('/api/v1/support/cases')
      .set('Authorization', buyer.auth)
      .send({
        orderRef: ref.toLowerCase(),
        problem: 'damaged',
        body: 'The speaker arrived with a cracked case.',
      })
      .expect(201);
    const c = opened.body as {
      ref: string;
      subject: string;
      status: string;
      order: { ref: string };
    };
    expect(c).toMatchObject({ status: 'OPEN', order: { ref: `${ref}-A` } });
    expect(c.subject).toContain('Damaged or faulty item');

    // Not someone else's order, and not someone else's case.
    const other = await customer(`other2-${tag}@example.test`);
    await api()
      .post('/api/v1/support/cases')
      .set('Authorization', other.auth)
      .send({
        orderRef: ref,
        problem: 'other',
        body: 'Trying another person’s order.',
      })
      .expect(404);
    await api()
      .get(`/api/v1/support/cases/${c.ref}`)
      .set('Authorization', other.auth)
      .expect(404);

    // Support sees it as a customer's case and replies.
    const inbox = (
      await api()
        .get('/api/v1/admin/support/cases')
        .set('Authorization', admin)
        .expect(200)
    ).body as {
      items: {
        ref: string;
        store: unknown;
        customer: { name: string } | null;
      }[];
    };
    expect(inbox.items.find((i) => i.ref === c.ref)).toMatchObject({
      store: null,
      customer: { name: 'Help Buyer' },
    });
    await api()
      .post(`/api/v1/admin/support/cases/${c.ref}/reply`)
      .set('Authorization', admin)
      .send({
        text: 'Sorry! Please send a photo; we’ll arrange a replacement.',
      })
      .expect(200);
    const mails = (
      await api()
        .get('/api/v1/dev/email/messages')
        .query({ email: buyer.email, limit: 5 })
        .expect(200)
    ).body as {
      kind: string;
      body: { text: string };
    }[];
    expect(mails.find((m) => m.kind === 'support_reply')?.body.text).toContain(
      `/help/${c.ref}`,
    );

    // The customer sees the reply and answers; the case is waiting on us again.
    const thread = (
      await api()
        .get(`/api/v1/support/cases/${c.ref}`)
        .set('Authorization', buyer.auth)
        .expect(200)
    ).body as {
      messages: { fromStaff: boolean; author: string }[];
    };
    expect(thread.messages[1]).toMatchObject({ fromStaff: true });
    expect(thread.messages[1].author).toMatch(/· WakaTrade support$/);
    const replied = await api()
      .post(`/api/v1/support/cases/${c.ref}/messages`)
      .set('Authorization', buyer.auth)
      .send({ text: 'Photo sent by email.' })
      .expect(200);
    expect((replied.body as { status: string }).status).toBe('OPEN');
    const mine = (
      await api()
        .get('/api/v1/support/cases')
        .set('Authorization', buyer.auth)
        .expect(200)
    ).body as { ref: string }[];
    expect(mine.map((x) => x.ref)).toContain(c.ref);
  });
});
