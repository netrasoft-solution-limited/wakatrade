/**
 * Admin operations: order and payment lookup, blocking customers, and
 * suspending stores (PRD §9).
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

describe('Admin operations', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const api = () => request(app.getHttpServer());
  let admin = '';
  let support = '';
  const store = {
    id: '',
    slug: '',
    owner: '',
    ownerEmail: '',
    variant: '',
    productId: '',
  };
  const buyer = { id: '', auth: '', phone: '', local: '' };
  let orderRef = '';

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
    support = await staffAuth(app, 'SUPPORT');

    const m = await prisma.merchant.create({
      data: {
        slug: `ops-${tag}`,
        name: `Ops Shop ${tag}`,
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
        name: `Ops Speaker ${tag}`,
        status: 'PUBLISHED',
      },
    });
    const v = await prisma.variant.create({
      data: {
        productId: p.id,
        merchantId: m.id,
        sku: `OPS-${rnd()}`,
        name: 'Default',
        priceKobo: BigInt(naira(5_000)),
        stock: 20,
      },
    });
    const ownerEmail = `ops-owner-${tag}@example.test`;
    const owner = await prisma.user.create({
      data: {
        name: 'Ops Owner',
        email: ownerEmail,
        emailVerifiedAt: new Date(),
        roles: { create: [{ role: 'MERCHANT' }] },
        memberships: { create: [{ merchantId: m.id, role: 'OWNER' }] },
      },
    });
    Object.assign(store, {
      id: m.id,
      slug: m.slug,
      variant: v.id,
      productId: p.id,
      ownerEmail,
      owner: `Bearer ${(await app.get(SessionService).create(owner.id, 'password')).token}`,
    });

    buyer.local = `0809${rnd()}`;
    buyer.phone = `+234${buyer.local.slice(1)}`;
    const u = await app
      .get(UsersService)
      .customerForVerifiedPhone(buyer.phone, `Ops Buyer ${tag}`);
    buyer.id = u.id;
    buyer.auth = `Bearer ${(await app.get(SessionService).create(u.id, 'sms_otp')).token}`;
    await api()
      .post('/api/v1/cart/items')
      .set('Authorization', buyer.auth)
      .send({ variantId: v.id, qty: 1 })
      .expect(200);
    const o = await api()
      .post('/api/v1/checkout/orders')
      .set('Authorization', buyer.auth)
      .send({
        idempotencyKey: randomUUID(),
        contactName: `Ops Buyer ${tag}`,
        address: { state: 'Lagos', area: 'Yaba', line: '1 Road' },
        paymentMethod: 'CARD',
        whatsappUpdates: false,
        expectedTotalKobo: naira(6_000),
      })
      .expect(201);
    orderRef = (o.body as { ref: string }).ref;
    const init = await api()
      .post(`/api/v1/orders/${orderRef}/payments`)
      .set('Authorization', buyer.auth)
      .expect(201);
    await api()
      .post(
        `/api/v1/dev/payments/sandbox/${(init.body as { reference: string }).reference}`,
      )
      .send({ outcome: 'success' })
      .expect(200);
  });

  afterAll(async () => {
    await prisma.product.updateMany({
      where: { merchantId: store.id },
      data: { status: 'ARCHIVED' },
    });
    await app.close();
  });

  it('finds orders by reference, sub-order, phone or name, and shows everything about one', async () => {
    const find = async (q: string) =>
      (
        (
          await api()
            .get('/api/v1/admin/orders')
            .query({ q })
            .set('Authorization', admin)
            .expect(200)
        ).body as {
          items: { ref: string }[];
        }
      ).items.map((i) => i.ref);
    expect(await find(orderRef)).toEqual([orderRef]);
    expect(await find(`${orderRef}-a`)).toEqual([orderRef]);
    expect(await find(buyer.local)).toContain(orderRef);
    expect(await find(`ops buyer ${tag}`)).toContain(orderRef);

    const d = (
      await api()
        .get(`/api/v1/admin/orders/${orderRef}-A`)
        .set('Authorization', support)
        .expect(200)
    ).body as {
      ref: string;
      paymentStatus: string;
      customer: { id: string; blocked: boolean };
      payments: { status: string; reference: string }[];
      webhooks: { event: string | null }[];
      timeline: { field: string; to: string }[];
      ledger: { type: string; amountKobo: number }[];
    };
    expect(d).toMatchObject({
      ref: orderRef,
      paymentStatus: 'PAID',
      customer: { id: buyer.id, blocked: false },
    });
    expect(d.payments[0].status).toBe('SUCCEEDED');
    expect(d.webhooks.length).toBeGreaterThan(0);
    expect(d.timeline.some((e) => e.to === 'PAID')).toBe(true);
    expect(d.ledger.map((l) => l.type).sort()).toEqual(['COMMISSION', 'SALE']);

    await api()
      .get('/api/v1/admin/orders/NOT-A-REF')
      .set('Authorization', admin)
      .expect(400);
    await api()
      .get('/api/v1/admin/orders')
      .set('Authorization', store.owner)
      .expect(403);
  });

  it('lists payments for admins only, with counts and problems', async () => {
    const res = await api()
      .get('/api/v1/admin/payments')
      .query({ q: orderRef })
      .set('Authorization', admin)
      .expect(200);
    const body = res.body as {
      items: { orderRef: string; status: string }[];
      counts: Record<string, number>;
    };
    expect(body.items[0]).toMatchObject({ orderRef, status: 'SUCCEEDED' });
    expect(body.counts.SUCCEEDED).toBeGreaterThan(0);
    expect(body.counts).toHaveProperty('LATE_PAYMENT_REVIEW');
    await api()
      .get('/api/v1/admin/payments')
      .set('Authorization', support)
      .expect(403);
  });

  it('blocks a customer: signed out, can’t sign in or shop on WhatsApp; unblocking restores access', async () => {
    const found = (
      await api()
        .get('/api/v1/admin/customers')
        .query({ q: buyer.local })
        .set('Authorization', admin)
        .expect(200)
    ).body as { id: string; orders: number }[];
    expect(found[0]).toMatchObject({ id: buyer.id, orders: 1 });

    await api()
      .post(`/api/v1/admin/customers/${buyer.id}/block`)
      .set('Authorization', admin)
      .send({ reason: 'x' })
      .expect(400);
    const blocked = await api()
      .post(`/api/v1/admin/customers/${buyer.id}/block`)
      .set('Authorization', admin)
      .send({ reason: 'Chargeback fraud on several orders' })
      .expect(200);
    expect(blocked.body).toMatchObject({
      blockedReason: 'Chargeback fraud on several orders',
      paidOrders: 1,
    });

    // Signed out everywhere.
    await api()
      .get('/api/v1/orders')
      .set('Authorization', buyer.auth)
      .expect(401);
    // Can't sign in again.
    await api()
      .post('/api/v1/auth/sms')
      .send({ phone: buyer.local })
      .expect(202);
    const sms = (
      (
        await api()
          .get('/api/v1/dev/whatsapp/messages')
          .query({ phone: buyer.phone, limit: 10 })
          .expect(200)
      ).body as {
        channel: string;
        body: { text?: string };
      }[]
    ).find((m) => m.channel === 'SMS');
    const code = /(\d{6})/.exec(sms!.body.text!)![1];
    const refused = await api()
      .post('/api/v1/auth/sms/verify')
      .send({ phone: buyer.local, code })
      .expect(403);
    expect((refused.body as { code: string }).code).toBe('ACCOUNT_BLOCKED');
    // WhatsApp: a notice, no shopping.
    await api()
      .post('/api/v1/dev/whatsapp/inbound')
      .send({ from: buyer.local, text: 'I want earbuds' })
      .expect(200);
    const wa = (
      (
        await api()
          .get('/api/v1/dev/whatsapp/messages')
          .query({ phone: buyer.phone, limit: 3 })
          .expect(200)
      ).body as {
        body: { text?: string };
      }[]
    ).map((m) => m.body.text ?? '');
    expect(wa.join(' ')).toContain('has been restricted');

    // The order page shows it.
    const d = (
      await api()
        .get(`/api/v1/admin/orders/${orderRef}`)
        .set('Authorization', admin)
        .expect(200)
    ).body as {
      customer: { blocked: boolean };
    };
    expect(d.customer.blocked).toBe(true);
    expect(
      await prisma.auditLog.count({
        where: { action: 'customer.blocked', targetId: buyer.id },
      }),
    ).toBe(1);

    await api()
      .post(`/api/v1/admin/customers/${buyer.id}/unblock`)
      .set('Authorization', admin)
      .send({ reason: 'Bank confirmed the payments were genuine' })
      .expect(200);
    await api()
      .post('/api/v1/auth/sms')
      .send({ phone: buyer.local })
      .expect(202);
    const sms2 = (
      (
        await api()
          .get('/api/v1/dev/whatsapp/messages')
          .query({ phone: buyer.phone, limit: 10 })
          .expect(200)
      ).body as {
        channel: string;
        body: { text?: string };
      }[]
    ).find((m) => m.channel === 'SMS');
    const code2 = /(\d{6})/.exec(sms2!.body.text!)![1];
    await api()
      .post('/api/v1/auth/sms/verify')
      .send({ phone: buyer.local, code: code2 })
      .expect(200);
  });

  it('won’t block WakaTrade staff', async () => {
    const staff = await prisma.user.findFirstOrThrow({
      where: { roles: { some: { role: 'SUPPORT' } } },
    });
    await api()
      .post(`/api/v1/admin/customers/${staff.id}/block`)
      .set('Authorization', admin)
      .send({ reason: 'Testing the staff guard' })
      .expect(400);
  });

  it('suspends a store: listings leave the shop and owners are told; reinstating brings them back', async () => {
    const inShop = async () =>
      (await api().get(`/api/v1/products/${store.productId}`)).status === 200;
    expect(await inShop()).toBe(true);

    const res = await api()
      .post(`/api/v1/admin/merchants/${store.id}/suspend`)
      .set('Authorization', admin)
      .send({ reason: 'Selling counterfeit items reported by customers' })
      .expect(200);
    expect(res.body).toMatchObject({
      status: 'SUSPENDED',
      suspensionReason: 'Selling counterfeit items reported by customers',
    });
    expect(await inShop()).toBe(false);
    await api()
      .post(`/api/v1/admin/merchants/${store.id}/suspend`)
      .set('Authorization', admin)
      .send({ reason: 'Again, to check the guard' })
      .expect(409);
    expect(
      await prisma.notification.count({
        where: { merchantId: store.id, kind: 'store_suspended' },
      }),
    ).toBe(1);
    const mail = (
      (
        await api()
          .get('/api/v1/dev/email/messages')
          .query({ email: store.ownerEmail, limit: 5 })
          .expect(200)
      ).body as {
        kind: string;
        body: { text: string };
      }[]
    ).find((m) => m.kind === 'merchant_suspended');
    expect(mail?.body.text).toContain('Selling counterfeit items');

    // The store can still see its paid order to fulfil it.
    await api()
      .get(`/api/v1/merchant/orders/${orderRef}-A`)
      .set('Authorization', store.owner)
      .expect(200);

    await api()
      .post(`/api/v1/admin/merchants/${store.id}/reinstate`)
      .set('Authorization', admin)
      .send({ reason: 'Items verified as genuine' })
      .expect(200);
    expect(await inShop()).toBe(true);
    await api()
      .post(`/api/v1/admin/merchants/${store.id}/reinstate`)
      .set('Authorization', admin)
      .send({ reason: 'Again, to check the guard' })
      .expect(409);
  });
});
