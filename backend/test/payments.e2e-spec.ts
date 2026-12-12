/**
 * Payments with the sandbox provider (which behaves like Paystack): initialise,
 * signed webhooks, server-side verification, ledger, late payments.
 */
import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { createHmac, randomUUID } from 'node:crypto';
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
const tag = Math.random().toString(36).slice(2, 8);

type Init = { reference: string; authorizationUrl: string; amountKobo: number };
type OrderBody = {
  ref: string;
  paymentStatus: string;
  subOrders: { fulfilmentStatus: string }[];
};

describe('Payments (sandbox provider)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let sandboxSecret: string;
  const api = () => request(app.getHttpServer());
  const ids = { shop: '', product: '', a: '', last: '' };

  async function customer() {
    const phone = `+234803${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`;
    const user = await app
      .get(UsersService)
      .customerForVerifiedPhone(phone, 'Pay Tester');
    const { token } = await app.get(SessionService).create(user.id, 'sms_otp');
    return { auth: `Bearer ${token}`, phone };
  }

  /** Places an order for `qty` of a variant; ₦1,000 Lagos delivery. */
  async function order(
    auth: string,
    variantId: string,
    qty: number,
    unitNaira: number,
  ) {
    await api()
      .post('/api/v1/cart/items')
      .set('Authorization', auth)
      .send({ variantId, qty })
      .expect(200);
    const res = await api()
      .post('/api/v1/checkout/orders')
      .set('Authorization', auth)
      .send({
        idempotencyKey: randomUUID(),
        contactName: 'Pay Tester',
        address: { state: 'Lagos', area: 'Yaba', line: '2 Test Road' },
        paymentMethod: 'CARD',
        whatsappUpdates: true,
        expectedTotalKobo: naira(unitNaira * qty + 1_000),
      })
      .expect(201);
    return res.body as OrderBody;
  }

  const start = async (auth: string, ref: string) =>
    (
      await api()
        .post(`/api/v1/orders/${ref}/payments`)
        .set('Authorization', auth)
        .expect(201)
    ).body as Init;
  const finish = (reference: string, outcome: 'success' | 'failed') =>
    api()
      .post(`/api/v1/dev/payments/sandbox/${reference}`)
      .send({ outcome })
      .expect(200);
  const view = async (auth: string, ref: string) =>
    (
      await api()
        .get(`/api/v1/orders/${ref}`)
        .set('Authorization', auth)
        .expect(200)
    ).body as OrderBody;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication({ rawBody: true });
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    sandboxSecret = app
      .get(ConfigService)
      .get<string>('SANDBOX_PAYMENT_SECRET')!;
    const redis = app.get(RedisService).client;
    const keys = await redis.keys('rl:pay:*');
    if (keys.length) await redis.del(...keys);

    const audio = await prisma.category.findUniqueOrThrow({
      where: { slug: 'audio' },
    });
    const shop = await prisma.merchant.create({
      data: {
        slug: `pay-shop-${tag}`,
        name: `Pay Shop ${tag}`,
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
    const product = await prisma.product.create({
      data: {
        merchantId: shop.id,
        categoryId: audio.id,
        name: `Pay Fixture ${tag}`,
        status: 'PUBLISHED',
      },
    });
    const v = (sku: string, price: number, stock: number) =>
      prisma.variant.create({
        data: {
          productId: product.id,
          merchantId: shop.id,
          sku: `${sku}-${tag}`,
          name: sku,
          priceKobo: BigInt(naira(price)),
          stock,
        },
      });
    Object.assign(ids, {
      shop: shop.id,
      product: product.id,
      a: (await v('A', 10_000, 50)).id,
      last: (await v('LAST', 3_000, 1)).id,
    });
  });

  afterAll(async () => {
    await prisma.product.update({
      where: { id: ids.product },
      data: { status: 'ARCHIVED' },
    });
    await app.close();
  });

  it('marks an order paid only after the provider confirms it, then books the ledger', async () => {
    const c = await customer();
    const o = await order(c.auth, ids.a, 2, 10_000);
    const init = await start(c.auth, o.ref);
    expect(init.authorizationUrl).toContain(
      `/api/v1/dev/payments/sandbox/${init.reference}`,
    );
    expect(init.amountKobo).toBe(naira(21_000));

    // The hosted page exists, and returning from it alone changes nothing.
    const html = await api()
      .get(`/api/v1/dev/payments/sandbox/${init.reference}`)
      .expect(200);
    expect(html.text).toContain('Approve payment');
    const early = await api()
      .post(`/api/v1/orders/${o.ref}/payments/verify`)
      .set('Authorization', c.auth)
      .expect(200);
    expect(early.body).toMatchObject({ paymentStatus: 'AWAITING_PAYMENT' });

    await finish(init.reference, 'success');
    const paid = await view(c.auth, o.ref);
    expect(paid.paymentStatus).toBe('PAID');
    expect(paid.subOrders[0].fulfilmentStatus).toBe('PENDING_ACCEPTANCE');

    const db = await prisma.order.findUniqueOrThrow({
      where: { ref: o.ref },
      include: {
        reservations: true,
        payments: true,
        merchantOrders: { include: { ledgerEntries: true } },
      },
    });
    expect(db.reservations.every((r) => r.status === 'COMMITTED')).toBe(true);
    expect(db.payments[0].status).toBe('SUCCEEDED');
    const mo = db.merchantOrders[0];
    const hoursToAccept = (mo.acceptBy!.getTime() - Date.now()) / 3_600_000;
    expect(hoursToAccept).toBeGreaterThan(3.9);
    expect(hoursToAccept).toBeLessThanOrEqual(4);
    const ledger = Object.fromEntries(
      mo.ledgerEntries.map((e) => [e.type, e.amountKobo]),
    );
    expect(ledger).toEqual({
      SALE: BigInt(naira(21_000)),
      COMMISSION: BigInt(-naira(1_600)),
    }); // 8% of ₦20,000
    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: ids.product } }))
        .soldCount,
    ).toBeGreaterThanOrEqual(2);

    const msgs = await prisma.message.findMany({
      where: { phone: c.phone, direction: 'OUTBOUND' },
    });
    expect(
      msgs.some((m) => JSON.stringify(m.body).includes(`order ${o.ref}`)),
    ).toBe(true);

    // Paying again is refused.
    const again = await api()
      .post(`/api/v1/orders/${o.ref}/payments`)
      .set('Authorization', c.auth)
      .expect(409);
    expect((again.body as { code: string }).code).toBe('ALREADY_PAID');
  });

  it('processes a repeated webhook once', async () => {
    const c = await customer();
    const o = await order(c.auth, ids.a, 1, 10_000);
    const init = await start(c.auth, o.ref);
    await finish(init.reference, 'success');
    await finish(init.reference, 'success'); // sandbox re-sends the identical signed webhook

    const txnId = JSON.parse(
      (await app
        .get(RedisService)
        .client.get(`sandbox:txn:${init.reference}`))!,
    ) as { id: string };
    expect(
      await prisma.paymentWebhookEvent.count({
        where: { provider: 'sandbox', eventId: `charge.success:${txnId.id}` },
      }),
    ).toBe(1);
    const entries = await prisma.ledgerEntry.count({
      where: { merchantOrder: { order: { ref: o.ref } } },
    });
    expect(entries).toBe(2);
  });

  it('rejects webhooks with a bad signature or for another provider', async () => {
    const body = JSON.stringify({
      event: 'charge.success',
      data: { id: 'x', reference: 'WTP-nope' },
    });
    await api()
      .post('/api/v1/webhooks/payments/sandbox')
      .set('Content-Type', 'application/json')
      .send(body)
      .expect(401);
    await api()
      .post('/api/v1/webhooks/payments/sandbox')
      .set('Content-Type', 'application/json')
      .set(
        'x-sandbox-signature',
        createHmac('sha512', 'wrong').update(body).digest('hex'),
      )
      .send(body)
      .expect(401);
    await api()
      .post('/api/v1/webhooks/payments/paystack')
      .set('Content-Type', 'application/json')
      .send(body)
      .expect(404);
  });

  it('ignores a validly signed success webhook the provider does not confirm', async () => {
    const c = await customer();
    const o = await order(c.auth, ids.a, 1, 10_000);
    const init = await start(c.auth, o.ref);
    // Forged "success" for a transaction the provider still has as pending.
    const body = JSON.stringify({
      event: 'charge.success',
      data: {
        id: `forged-${tag}`,
        reference: init.reference,
        amount: init.amountKobo,
      },
    });
    const res = await api()
      .post('/api/v1/webhooks/payments/sandbox')
      .set('Content-Type', 'application/json')
      .set(
        'x-sandbox-signature',
        createHmac('sha512', sandboxSecret).update(body).digest('hex'),
      )
      .send(body)
      .expect(200);
    expect(res.body).toMatchObject({ outcome: 'not_successful' });
    expect((await view(c.auth, o.ref)).paymentStatus).toBe('AWAITING_PAYMENT');
  });

  it('refuses to mark paid when the provider reports a different amount', async () => {
    const c = await customer();
    const o = await order(c.auth, ids.a, 1, 10_000);
    const init = await start(c.auth, o.ref);
    const redis = app.get(RedisService).client;
    const txn = JSON.parse(
      (await redis.get(`sandbox:txn:${init.reference}`))!,
    ) as { amountKobo: string };
    await redis.set(
      `sandbox:txn:${init.reference}`,
      JSON.stringify({ ...txn, amountKobo: '100' }),
      'KEEPTTL',
    );

    const res = await finish(init.reference, 'success');
    expect((res.body as { webhook: { outcome: string } }).webhook.outcome).toBe(
      'amount_mismatch',
    );
    expect((await view(c.auth, o.ref)).paymentStatus).toBe('AWAITING_PAYMENT');
    const exception = await prisma.orderEvent.findFirst({
      where: { order: { ref: o.ref }, toStatus: 'RECONCILIATION_EXCEPTION' },
    });
    expect(exception?.note).toContain('Amount mismatch');
  });

  it('lets the customer retry after a declined payment', async () => {
    const c = await customer();
    const o = await order(c.auth, ids.a, 1, 10_000);
    const first = await start(c.auth, o.ref);
    await finish(first.reference, 'failed');
    expect(
      (
        await prisma.payment.findUniqueOrThrow({
          where: { reference: first.reference },
        })
      ).status,
    ).toBe('FAILED');
    expect((await view(c.auth, o.ref)).paymentStatus).toBe('AWAITING_PAYMENT');

    const second = await start(c.auth, o.ref);
    expect(second.reference).not.toBe(first.reference);
    await finish(second.reference, 'success');
    expect((await view(c.auth, o.ref)).paymentStatus).toBe('PAID');
  });

  it('accepts a late payment and re-reserves stock when it is still available', async () => {
    const c = await customer();
    const o = await order(c.auth, ids.a, 3, 10_000);
    const init = await start(c.auth, o.ref);
    await prisma.order.update({
      where: { ref: o.ref },
      data: { holdUntil: new Date(Date.now() - 1000) },
    });
    await sweepUntil(
      () => app.get(ReservationExpiryService).releaseExpired(),
      o.ref,
    );
    expect((await view(c.auth, o.ref)).paymentStatus).toBe('PAYMENT_FAILED');
    await api()
      .post(`/api/v1/orders/${o.ref}/payments`)
      .set('Authorization', c.auth)
      .expect(409); // window closed

    const before = (
      await prisma.variant.findUniqueOrThrow({ where: { id: ids.a } })
    ).stock;
    const res = await finish(init.reference, 'success'); // money arrives late
    expect((res.body as { webhook: { outcome: string } }).webhook.outcome).toBe(
      'paid_late',
    );
    const after = await view(c.auth, o.ref);
    expect(after.paymentStatus).toBe('PAID');
    expect(after.subOrders[0].fulfilmentStatus).toBe('PENDING_ACCEPTANCE');
    expect(
      (await prisma.variant.findUniqueOrThrow({ where: { id: ids.a } })).stock,
    ).toBe(before - 3);
  });

  it('sends a late payment to review when the stock was sold to someone else', async () => {
    const [late, other] = [await customer(), await customer()];
    const o = await order(late.auth, ids.last, 1, 3_000);
    const init = await start(late.auth, o.ref);
    await prisma.order.update({
      where: { ref: o.ref },
      data: { holdUntil: new Date(Date.now() - 1000) },
    });
    await sweepUntil(
      () => app.get(ReservationExpiryService).releaseExpired(),
      o.ref,
    );
    await order(other.auth, ids.last, 1, 3_000); // the released unit is bought

    const res = await finish(init.reference, 'success');
    expect((res.body as { webhook: { outcome: string } }).webhook.outcome).toBe(
      'late_review',
    );
    expect((await view(late.auth, o.ref)).paymentStatus).toBe(
      'LATE_PAYMENT_REVIEW',
    );
    expect(
      (await prisma.variant.findUniqueOrThrow({ where: { id: ids.last } }))
        .stock,
    ).toBe(0);
    expect(
      await prisma.ledgerEntry.count({
        where: { merchantOrder: { order: { ref: o.ref } } },
      }),
    ).toBe(0);
    // The refund is recorded straight away so it can't be forgotten.
    const refunds = (
      (await view(late.auth, o.ref)) as unknown as {
        refunds: { amountKobo: number; reason: string; status: string }[];
      }
    ).refunds;
    expect(refunds).toEqual([
      expect.objectContaining({
        amountKobo: naira(4_000),
        reason: 'late_payment_no_stock',
        status: 'PENDING',
      }),
    ]);
  });

  it('records a refund when the same order is paid twice', async () => {
    const c = await customer();
    const o = await order(c.auth, ids.a, 1, 10_000);
    // Two payment pages opened before either was completed.
    const [first, second] = [
      await start(c.auth, o.ref),
      await start(c.auth, o.ref),
    ];
    await finish(first.reference, 'success');
    const res = await finish(second.reference, 'success');
    expect((res.body as { webhook: { outcome: string } }).webhook.outcome).toBe(
      'duplicate_payment',
    );
    const refunds = await prisma.refund.findMany({
      where: { order: { ref: o.ref } },
      include: { payment: true },
    });
    expect(refunds).toHaveLength(1);
    expect(refunds[0]).toMatchObject({
      reason: 'duplicate_payment',
      amountKobo: BigInt(naira(11_000)),
      merchantOrderId: null,
    });
    expect(refunds[0].payment.reference).toBe(second.reference);
    // Booked once, not twice.
    expect(
      await prisma.ledgerEntry.count({
        where: { merchantOrder: { order: { ref: o.ref } }, type: 'SALE' },
      }),
    ).toBe(1);
  });

  it('only lets the order’s customer pay or verify', async () => {
    const [owner, stranger] = [await customer(), await customer()];
    const o = await order(owner.auth, ids.a, 1, 10_000);
    await api()
      .post(`/api/v1/orders/${o.ref}/payments`)
      .set('Authorization', stranger.auth)
      .expect(404);
    await api().post(`/api/v1/orders/${o.ref}/payments`).expect(401);
    await api()
      .post('/api/v1/orders/not-a-ref/payments')
      .set('Authorization', owner.auth)
      .expect(400);
  });
});
