/**
 * Merchant fulfilment (PRD §8.4, §10.2, §10.5): access rules, the transition
 * table, rejection and timeout with refunds and ledger reversal, reminders.
 */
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
import { FulfilmentService } from '../src/fulfilment/fulfilment.service';
import { configureApp } from '../src/main';
import { PrismaService } from '../src/prisma/prisma.service';
import { RedisService } from '../src/redis/redis.service';

const naira = (n: number) => n * 100;
const tag = Math.random().toString(36).slice(2, 8);
const rnd = () => String(Math.floor(Math.random() * 1e7)).padStart(7, '0');

type SubView = {
  ref: string;
  fulfilmentStatus: string;
  deliveryStatus: string;
  actions: string[];
  customer: {
    revealed: boolean;
    phone: string;
    addressLine: string | null;
    instructions: string | null;
  };
  totals: { totalKobo: number; commissionKobo: number; netKobo: number };
  refund: { amountKobo: number; status: string } | null;
  history: { to: string; actor: string; note: string | null }[];
};
type CustomerView = {
  ref: string;
  paymentStatus: string;
  subOrders: {
    ref: string;
    fulfilmentStatus: string;
    rejectReason: string | null;
    cancelReason: string | null;
    refunds: { amountKobo: number; reason: string; status: string }[];
    dispatch: { courier: string; trackingRef: string | null } | null;
  }[];
};

describe('Merchant fulfilment', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const api = () => request(app.getHttpServer());
  /** Delivery store (₦1,000 to Lagos) and pickup-only store, with one staff login each. */
  const shops = {
    del: { id: '', auth: '', phone: '', variant: '', product: '' },
    pick: { id: '', auth: '', phone: '', variant: '', product: '' },
  };
  let outsiderAuth = '';

  async function customer() {
    const phone = `+234803${rnd()}`;
    const user = await app
      .get(UsersService)
      .customerForVerifiedPhone(phone, 'Fulfil Tester');
    const { token } = await app.get(SessionService).create(user.id, 'sms_otp');
    return { auth: `Bearer ${token}`, phone };
  }

  async function staff(name: string, merchantId?: string) {
    const phone = `+234806${rnd()}`;
    const user = await prisma.user.create({
      data: {
        name,
        phone,
        email: `${name.toLowerCase().replace(/\W/g, '')}-${tag}@shop.example`,
        roles: { create: [{ role: 'MERCHANT' }] },
        ...(merchantId
          ? { memberships: { create: [{ merchantId, role: 'OWNER' }] } }
          : {}),
      },
    });
    const { token } = await app.get(SessionService).create(user.id, 'password');
    return { auth: `Bearer ${token}`, phone };
  }

  /** Places and pays for an order with 2 × ₦10,000 from the delivery store and 1 × ₦5,000 from the pickup store. */
  async function paidOrder(opts: { pickupItem?: boolean } = {}) {
    const c = await customer();
    const add = (variantId: string, qty: number) =>
      api()
        .post('/api/v1/cart/items')
        .set('Authorization', c.auth)
        .send({ variantId, qty })
        .expect(200);
    await add(shops.del.variant, 2);
    if (opts.pickupItem !== false) await add(shops.pick.variant, 1);
    const total =
      naira(20_000 + 1_000) + (opts.pickupItem !== false ? naira(5_000) : 0);
    const placed = await api()
      .post('/api/v1/checkout/orders')
      .set('Authorization', c.auth)
      .send({
        idempotencyKey: randomUUID(),
        contactName: 'Fulfil Tester',
        address: {
          state: 'Lagos',
          area: 'Yaba',
          line: '14 Herbert Macaulay Way',
          instructions: 'Call at the gate',
        },
        paymentMethod: 'CARD',
        whatsappUpdates: true,
        expectedTotalKobo: total,
      })
      .expect(201);
    const o = placed.body as CustomerView;
    const init = await api()
      .post(`/api/v1/orders/${o.ref}/payments`)
      .set('Authorization', c.auth)
      .expect(201);
    await api()
      .post(
        `/api/v1/dev/payments/sandbox/${(init.body as { reference: string }).reference}`,
      )
      .send({ outcome: 'success' })
      .expect(200);
    return { c, ref: o.ref, delRef: `${o.ref}-A`, pickRef: `${o.ref}-B` };
  }

  const sub = async (auth: string, ref: string) =>
    (
      await api()
        .get(`/api/v1/merchant/orders/${ref}`)
        .set('Authorization', auth)
        .expect(200)
    ).body as SubView;
  const act = (auth: string, ref: string, action: string, body = {}) =>
    api()
      .post(`/api/v1/merchant/orders/${ref}/${action}`)
      .set('Authorization', auth)
      .send(body);
  const customerView = async (auth: string, ref: string) =>
    (
      await api()
        .get(`/api/v1/orders/${ref}`)
        .set('Authorization', auth)
        .expect(200)
    ).body as CustomerView;
  const stock = async (id: string) =>
    (await prisma.variant.findUniqueOrThrow({ where: { id } })).stock;
  const lastMessage = async (phone: string) =>
    JSON.stringify(
      (
        await prisma.message.findFirst({
          where: { phone, direction: 'OUTBOUND' },
          orderBy: { createdAt: 'desc' },
        })
      )?.body ?? '',
    );

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication({ rawBody: true });
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    const redis = app.get(RedisService).client;
    const keys = await redis.keys('rl:pay:*');
    if (keys.length) await redis.del(...keys);

    const audio = await prisma.category.findUniqueOrThrow({
      where: { slug: 'audio' },
    });
    for (const [key, method] of [
      ['del', 'DELIVERY'],
      ['pick', 'PICKUP'],
    ] as const) {
      const shop = await prisma.merchant.create({
        data: {
          slug: `fulfil-${key}-${tag}`,
          name: `Fulfil ${key} ${tag}`,
          city: 'Lagos',
          state: 'Lagos',
          status: 'APPROVED',
          verifiedAt: new Date(),
          pickupAddress: method === 'PICKUP' ? '5 Market Road, Yaba' : null,
          ...(method === 'DELIVERY'
            ? {
                deliveryRates: {
                  create: [
                    {
                      state: 'Lagos',
                      feeKobo: BigInt(naira(1_000)),
                      etaText: '1 day',
                    },
                  ],
                },
              }
            : {}),
        },
      });
      const product = await prisma.product.create({
        data: {
          merchantId: shop.id,
          categoryId: audio.id,
          name: `Fulfil Fixture ${key} ${tag}`,
          status: 'PUBLISHED',
        },
      });
      const variant = await prisma.variant.create({
        data: {
          productId: product.id,
          merchantId: shop.id,
          sku: `F-${key}-${tag}`,
          name: key,
          priceKobo: BigInt(naira(key === 'del' ? 10_000 : 5_000)),
          stock: 100,
        },
      });
      const login = await staff(`Owner ${key}`, shop.id);
      Object.assign(shops[key], {
        id: shop.id,
        variant: variant.id,
        product: product.id,
        ...login,
      });
    }
    outsiderAuth = (await staff('Outsider')).auth;
  });

  afterAll(async () => {
    await prisma.product.updateMany({
      where: { id: { in: [shops.del.product, shops.pick.product] } },
      data: { status: 'ARCHIVED' },
    });
    await app.close();
  });

  it('shows a store only its own paid sub-orders, with contact details hidden until accepted', async () => {
    const { c, ref, delRef, pickRef } = await paidOrder();

    // The new-order alert reached the store owner.
    expect(await lastMessage(shops.del.phone)).toContain(
      `New paid order ${delRef}`,
    );

    const v = await sub(shops.del.auth, delRef);
    expect(v.fulfilmentStatus).toBe('PENDING_ACCEPTANCE');
    expect(v.actions).toEqual(['accept', 'reject']);
    expect(v.customer.revealed).toBe(false);
    expect(v.customer.phone).toContain('•••');
    expect(v.customer.phone).not.toBe(c.phone);
    expect(v.customer.addressLine).toBeNull();
    expect(v.customer.instructions).toBeNull();
    // 8% commission on ₦20,000; the merchant sees their own net.
    expect(v.totals).toMatchObject({
      totalKobo: naira(21_000),
      commissionKobo: naira(1_600),
      netKobo: naira(19_400),
    });

    // Other stores and other roles get nothing.
    await api()
      .get(`/api/v1/merchant/orders/${pickRef}`)
      .set('Authorization', shops.del.auth)
      .expect(404);
    await api()
      .get(`/api/v1/merchant/orders/${delRef}`)
      .set('Authorization', outsiderAuth)
      .expect(404);
    await act(outsiderAuth, delRef, 'accept').expect(404);
    await api()
      .get('/api/v1/merchant/orders')
      .set('Authorization', outsiderAuth)
      .expect(403);
    await api()
      .get(`/api/v1/merchant/orders/${delRef}`)
      .set('Authorization', c.auth)
      .expect(403);
    await api().get(`/api/v1/merchant/orders/${delRef}`).expect(401);
    await api()
      .get('/api/v1/merchant/orders/not-a-ref')
      .set('Authorization', shops.del.auth)
      .expect(400);

    const list = await api()
      .get('/api/v1/merchant/orders?tab=action')
      .set('Authorization', shops.del.auth)
      .expect(200);
    const body = list.body as {
      counts: Record<string, number>;
      items: { ref: string; totalKobo: number }[];
    };
    expect(body.items.map((i) => i.ref)).toContain(delRef);
    expect(body.items.map((i) => i.ref)).not.toContain(pickRef);
    expect(body.counts.action).toBeGreaterThanOrEqual(1);
    expect(ref).toBeTruthy();

    // Exact statuses, search by ref or customer name, counts per status, item summary.
    const filtered = (
      await api()
        .get(
          `/api/v1/merchant/orders?status=PENDING_ACCEPTANCE,ACCEPTED&q=${encodeURIComponent(ref.toLowerCase())}`,
        )
        .set('Authorization', shops.del.auth)
        .expect(200)
    ).body as {
      statusCounts: Record<string, number>;
      items: {
        ref: string;
        paymentStatus: string;
        items: { productName: string; qty: number; unitPriceKobo: number }[];
      }[];
    };
    expect(filtered.items.map((i) => i.ref)).toEqual([delRef]);
    expect(filtered.items[0]).toMatchObject({
      paymentStatus: 'PAID',
      items: [{ qty: 2, unitPriceKobo: naira(10_000) }],
    });
    expect(filtered.statusCounts.PENDING_ACCEPTANCE).toBeGreaterThanOrEqual(1);
    const byName = (
      await api()
        .get(
          '/api/v1/merchant/orders?status=PENDING_ACCEPTANCE&q=fulfil%20tester',
        )
        .set('Authorization', shops.del.auth)
        .expect(200)
    ).body as { items: { ref: string }[] };
    expect(byName.items.map((i) => i.ref)).toContain(delRef);
    await api()
      .get('/api/v1/merchant/orders?status=not-a-status')
      .set('Authorization', shops.del.auth)
      .expect(400);

    // Finance: the store's own ledger only.
    const fin = (
      await api()
        .get('/api/v1/merchant/finance?days=7')
        .set('Authorization', shops.del.auth)
        .expect(200)
    ).body as {
      balances: { pendingKobo: number };
      entries: { ref: string; type: string; amountKobo: number }[];
    };
    const mine = fin.entries.filter((e) => e.ref === delRef);
    expect(mine.map((e) => [e.type, e.amountKobo]).sort()).toEqual([
      ['COMMISSION', -naira(1_600)],
      ['SALE', naira(21_000)],
    ]);
    expect(fin.entries.some((e) => e.ref === pickRef)).toBe(false);
    expect(fin.balances.pendingKobo).toBeGreaterThan(0);
    await api()
      .get('/api/v1/merchant/finance')
      .set('Authorization', c.auth)
      .expect(403);
  });

  it('hides orders that are not paid yet', async () => {
    const c = await customer();
    await api()
      .post('/api/v1/cart/items')
      .set('Authorization', c.auth)
      .send({ variantId: shops.del.variant, qty: 1 })
      .expect(200);
    const placed = await api()
      .post('/api/v1/checkout/orders')
      .set('Authorization', c.auth)
      .send({
        idempotencyKey: randomUUID(),
        contactName: 'Unpaid',
        address: { state: 'Lagos', area: 'Yaba', line: '1 Road' },
        paymentMethod: 'CARD',
        whatsappUpdates: false,
        expectedTotalKobo: naira(11_000),
      })
      .expect(201);
    const ref = `${(placed.body as CustomerView).ref}-A`;
    await api()
      .get(`/api/v1/merchant/orders/${ref}`)
      .set('Authorization', shops.del.auth)
      .expect(404);
    await act(shops.del.auth, ref, 'accept').expect(404);
  });

  it('takes a delivery order from accept to delivered, telling the customer along the way', async () => {
    const { c, ref, delRef } = await paidOrder({ pickupItem: false });

    const accepted = (await act(shops.del.auth, delRef, 'accept').expect(200))
      .body as SubView;
    expect(accepted.fulfilmentStatus).toBe('ACCEPTED');
    expect(accepted.customer).toMatchObject({
      revealed: true,
      phone: c.phone,
      addressLine: '14 Herbert Macaulay Way',
      instructions: 'Call at the gate',
    });
    expect(await lastMessage(c.phone)).toContain('accepted your order');

    // Repeating is harmless: same state, no second event.
    await act(shops.del.auth, delRef, 'accept').expect(200);
    expect(
      await prisma.orderEvent.count({
        where: { merchantOrder: { ref: delRef }, toStatus: 'ACCEPTED' },
      }),
    ).toBe(1);

    // Steps out of order or for the other method are refused.
    const early = await act(shops.del.auth, delRef, 'deliver').expect(409);
    expect((early.body as { code: string }).code).toBe('INVALID_TRANSITION');
    const wrong = await act(shops.del.auth, delRef, 'ready').expect(422);
    expect((wrong.body as { code: string }).code).toBe('WRONG_METHOD');
    await act(shops.del.auth, delRef, 'dispatch', {}).expect(400);
    await act(shops.del.auth, delRef, 'reject', {
      reason: 'other',
      note: 'too late',
    }).expect(409);

    await act(shops.del.auth, delRef, 'prepare').expect(200);
    const sent = (
      await act(shops.del.auth, delRef, 'dispatch', {
        courier: 'GIG Logistics',
        contact: '0803 000 0000',
        trackingRef: 'GIG-123',
      }).expect(200)
    ).body as SubView;
    expect(sent).toMatchObject({
      fulfilmentStatus: 'DISPATCHED',
      deliveryStatus: 'IN_TRANSIT',
    });
    expect(await lastMessage(c.phone)).toContain(
      'on the way with GIG Logistics',
    );

    await act(shops.del.auth, delRef, 'failed-attempt', {
      note: 'No answer at the gate',
    }).expect(200);
    expect((await sub(shops.del.auth, delRef)).actions).toEqual([
      'deliver',
      'retry_delivery',
    ]);
    await act(shops.del.auth, delRef, 'retry-delivery').expect(200);
    const done = (
      await act(shops.del.auth, delRef, 'deliver', {
        note: 'Received by Chinedu',
      }).expect(200)
    ).body as SubView;
    expect(done).toMatchObject({
      fulfilmentStatus: 'DELIVERED',
      deliveryStatus: 'DELIVERED',
      actions: [],
    });
    expect(done.history.map((h) => h.to)).toEqual([
      'PAID',
      'PENDING_ACCEPTANCE',
      'ACCEPTED',
      'PREPARING',
      'DISPATCHED',
      'IN_TRANSIT',
      'FAILED_ATTEMPT',
      'OUT_FOR_DELIVERY',
      'DELIVERED',
      'DELIVERED',
    ]);
    expect(done.history[0].note).toBeNull(); // provider refs stay private

    const cv = await customerView(c.auth, ref);
    expect(cv.subOrders[0]).toMatchObject({
      fulfilmentStatus: 'DELIVERED',
      dispatch: { courier: 'GIG Logistics', trackingRef: 'GIG-123' },
    });
  });

  it('rejects one store’s part: stock back, ledger reversed, refund recorded, other part untouched', async () => {
    const { c, ref, delRef, pickRef } = await paidOrder();
    const before = await stock(shops.pick.variant);

    const noNote = await act(shops.pick.auth, pickRef, 'reject', {
      reason: 'other',
    }).expect(400);
    expect((noNote.body as { code: string }).code).toBe('NOTE_REQUIRED');
    await act(shops.pick.auth, pickRef, 'reject', {
      reason: 'made_up',
    }).expect(400);

    const rejected = (
      await act(shops.pick.auth, pickRef, 'reject', {
        reason: 'pricing_error',
        note: 'Listed at the wrong price',
      }).expect(200)
    ).body as SubView;
    expect(rejected.fulfilmentStatus).toBe('REJECTED');
    expect(rejected.customer.revealed).toBe(false);
    expect(rejected.refund).toEqual({
      amountKobo: naira(5_000),
      status: 'PENDING',
    });
    expect(rejected.actions).toEqual([]);
    expect(await stock(shops.pick.variant)).toBe(before + 1);

    // Ledger: original entries kept, cancelled out by new ones (net 0).
    const entries = await prisma.ledgerEntry.findMany({
      where: { merchantOrder: { ref: pickRef } },
    });
    expect(entries.map((e) => e.type).sort()).toEqual([
      'COMMISSION',
      'COMMISSION_REVERSAL',
      'REFUND',
      'SALE',
    ]);
    expect(entries.reduce((s, e) => s + e.amountKobo, 0n)).toBe(0n);
    expect(entries.every((e) => e.status === 'REVERSED')).toBe(true);
    // The other store's earnings are unaffected.
    const other = await prisma.ledgerEntry.findMany({
      where: { merchantOrder: { ref: delRef } },
    });
    expect(other.map((e) => e.type).sort()).toEqual(['COMMISSION', 'SALE']);

    // Accepting after rejecting is refused.
    await act(shops.pick.auth, pickRef, 'accept').expect(409);

    const cv = await customerView(c.auth, ref);
    expect(cv.paymentStatus).toBe('PAID'); // refunds in progress live on refund records
    const [a, b] = cv.subOrders;
    expect(a.fulfilmentStatus).toBe('PENDING_ACCEPTANCE');
    expect(a.refunds).toEqual([]);
    expect(b).toMatchObject({
      fulfilmentStatus: 'REJECTED',
      rejectReason: 'pricing_error',
    });
    expect(b.refunds).toEqual([
      expect.objectContaining({
        amountKobo: naira(5_000),
        reason: 'merchant_rejected',
        status: 'PENDING',
      }),
    ]);
    expect(JSON.stringify(cv)).not.toContain('Listed at the wrong price');
    expect(await lastMessage(c.phone)).toContain('A refund of ₦5,000');

    // The delivery store accepts its part as normal.
    await act(shops.del.auth, delRef, 'accept').expect(200);
  });

  it('does not put stock back on sale when the merchant says it is out of stock', async () => {
    const { delRef } = await paidOrder({ pickupItem: false });
    const before = await stock(shops.del.variant);
    const res = (
      await act(shops.del.auth, delRef, 'reject', {
        reason: 'out_of_stock',
      }).expect(200)
    ).body as SubView;
    // Delivery fee is refunded too: the order was never dispatched.
    expect(res.refund?.amountKobo).toBe(naira(21_000));
    expect(await stock(shops.del.variant)).toBe(before);
    expect(
      await prisma.stockReservation.count({
        where: {
          order: { ref: delRef.slice(0, -2) },
          status: { not: 'RELEASED' },
        },
      }),
    ).toBe(0);
  });

  it('reminds the store before the deadline, once', async () => {
    const { delRef } = await paidOrder({ pickupItem: false });
    await prisma.merchantOrder.update({
      where: { ref: delRef },
      data: { acceptBy: new Date(Date.now() + 30 * 60_000) },
    });
    const sweep = app.get(AcceptanceDeadlineService);
    expect(await sweepUntil(() => sweep.sendReminders(), delRef)).toContain(
      delRef,
    );
    expect(await lastMessage(shops.del.phone)).toContain(
      `Reminder: order ${delRef}`,
    );
    expect(await sweep.sendReminders()).not.toContain(delRef);
  });

  it('cancels and refunds a sub-order nobody accepted in time', async () => {
    const { c, ref, delRef, pickRef } = await paidOrder();
    await act(shops.pick.auth, pickRef, 'accept').expect(200);
    await prisma.merchantOrder.update({
      where: { ref: delRef },
      data: { acceptBy: new Date(Date.now() - 1000) },
    });
    const before = await stock(shops.del.variant);

    // Past the deadline but before the sweep: the merchant can no longer decide.
    const late = await act(shops.del.auth, delRef, 'accept').expect(409);
    expect((late.body as { code: string }).code).toBe('ACCEPT_WINDOW_CLOSED');
    expect((await sub(shops.del.auth, delRef)).actions).toEqual([]);

    const deadlines = app.get(AcceptanceDeadlineService);
    const cancelled = await sweepUntil(
      async () => (await deadlines.sweep()).cancelled,
      delRef,
    );
    expect(cancelled).toContain(delRef);
    expect(cancelled).not.toContain(pickRef); // accepted parts are never touched

    const v = await sub(shops.del.auth, delRef);
    expect(v.fulfilmentStatus).toBe('CANCELLED');
    expect(v.refund).toEqual({ amountKobo: naira(21_000), status: 'PENDING' });
    expect(v.history.at(-2)).toMatchObject({
      to: 'CANCELLED',
      actor: 'wakatrade',
    });
    expect(await stock(shops.del.variant)).toBe(before + 2);
    expect(await lastMessage(shops.del.phone)).toContain(
      'wasn’t accepted in time',
    );
    expect(await lastMessage(c.phone)).toContain('didn’t confirm');

    const cv = await customerView(c.auth, ref);
    expect(cv.subOrders[0]).toMatchObject({
      fulfilmentStatus: 'CANCELLED',
      cancelReason: 'merchant_timeout',
    });
    expect(cv.subOrders[1].fulfilmentStatus).toBe('ACCEPTED');

    // Sweeping again does nothing more.
    expect(
      (await app.get(AcceptanceDeadlineService).sweep()).cancelled,
    ).not.toContain(delRef);
    expect(
      await prisma.refund.count({ where: { merchantOrder: { ref: delRef } } }),
    ).toBe(1);
  });

  it('lets exactly one of a last-second accept and the timeout win', async () => {
    for (let round = 0; round < 3; round++) {
      const { delRef } = await paidOrder({ pickupItem: false });
      const mo = await prisma.merchantOrder.update({
        where: { ref: delRef },
        data: { acceptBy: new Date(Date.now() + 400) },
      });
      await new Promise((r) => setTimeout(r, 300));
      const [accept, timeout] = await Promise.allSettled([
        act(shops.del.auth, delRef, 'accept'),
        new Promise((r) => setTimeout(r, 100)).then(() =>
          app
            .get(FulfilmentService)
            .cancelForTimeout(mo.id, new Date(Date.now() + 1000)),
        ),
      ]);
      const final = await prisma.merchantOrder.findUniqueOrThrow({
        where: { id: mo.id },
        include: { refunds: true },
      });
      const accepted =
        accept.status === 'fulfilled' && accept.value.status === 200;
      const cancelled =
        timeout.status === 'fulfilled' && timeout.value === delRef;
      expect(accepted !== cancelled).toBe(true);
      expect(final.fulfilmentStatus).toBe(accepted ? 'ACCEPTED' : 'CANCELLED');
      expect(final.refunds).toHaveLength(accepted ? 0 : 1);
    }
  });
});
