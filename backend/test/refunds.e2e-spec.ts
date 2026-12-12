/**
 * Refund execution (PRD §10.3, §10.5, §13) with the sandbox provider: sending,
 * provider confirmation, payment status, retries, review, the late-payment grace period.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { SessionService } from '../src/auth/session.service';
import { UsersService } from '../src/auth/users.service';
import { ReservationExpiryService } from '../src/checkout/reservation-expiry.service';
import { configureApp } from '../src/main';
import { sweepUntil } from './sweep-helpers';
import {
  PAYMENT_PROVIDER,
  ProviderError,
  type PaymentProvider,
} from '../src/payments/provider';
import { MAX_ATTEMPTS, RefundsService } from '../src/payments/refunds.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { RedisService } from '../src/redis/redis.service';

const naira = (n: number) => n * 100;
const tag = Math.random().toString(36).slice(2, 8);
const rnd = () => String(Math.floor(Math.random() * 1e7)).padStart(7, '0');
const MIN = 60_000;

describe('Refunds (sandbox provider)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let refunds: RefundsService;
  let provider: PaymentProvider;
  const api = () => request(app.getHttpServer());
  /** Two stores, both delivering to Lagos for ₦1,000. */
  const shops = {
    a: { id: '', auth: '', variant: '', product: '' },
    b: { id: '', auth: '', variant: '', product: '' },
  };
  let adminAuth = '';

  async function session(
    roles: ('CUSTOMER' | 'MERCHANT' | 'ADMIN')[],
    merchantId?: string,
  ) {
    const phone = `+234807${rnd()}`;
    const user = roles.includes('CUSTOMER')
      ? await app
          .get(UsersService)
          .customerForVerifiedPhone(phone, 'Refund Tester')
      : await prisma.user.create({
          data: {
            name: `Staff ${tag}`,
            phone,
            email: `staff-${rnd()}-${tag}@example.test`,
            roles: { create: roles.map((role) => ({ role })) },
            ...(merchantId
              ? { memberships: { create: [{ merchantId, role: 'OWNER' }] } }
              : {}),
          },
        });
    const { token } = await app
      .get(SessionService)
      .create(user.id, roles.includes('CUSTOMER') ? 'sms_otp' : 'password');
    return { auth: `Bearer ${token}`, phone };
  }

  /** Places an order: ₦10,000 from store A and (optionally) ₦4,000 from store B, each + ₦1,000 delivery. */
  async function placeOrder(withB = true) {
    const c = await session(['CUSTOMER']);
    for (const [v, on] of [
      [shops.a.variant, true],
      [shops.b.variant, withB],
    ] as const)
      if (on)
        await api()
          .post('/api/v1/cart/items')
          .set('Authorization', c.auth)
          .send({ variantId: v, qty: 1 })
          .expect(200);
    const res = await api()
      .post('/api/v1/checkout/orders')
      .set('Authorization', c.auth)
      .send({
        idempotencyKey: randomUUID(),
        contactName: 'Refund Tester',
        address: { state: 'Lagos', area: 'Yaba', line: '1 Test Road' },
        paymentMethod: 'CARD',
        whatsappUpdates: true,
        expectedTotalKobo: naira(11_000) + (withB ? naira(5_000) : 0),
      })
      .expect(201);
    return { c, ref: (res.body as { ref: string }).ref };
  }

  const startPayment = async (auth: string, ref: string) =>
    (
      (
        await api()
          .post(`/api/v1/orders/${ref}/payments`)
          .set('Authorization', auth)
          .expect(201)
      ).body as { reference: string }
    ).reference;
  const pay = (reference: string) =>
    api()
      .post(`/api/v1/dev/payments/sandbox/${reference}`)
      .send({ outcome: 'success' })
      .expect(200);

  async function paidOrder(withB = true) {
    const o = await placeOrder(withB);
    await pay(await startPayment(o.c.auth, o.ref));
    return o;
  }

  const reject = (auth: string, subRef: string) =>
    api()
      .post(`/api/v1/merchant/orders/${subRef}/reject`)
      .set('Authorization', auth)
      .send({ reason: 'cannot_deliver' })
      .expect(200);
  const refundFor = (subRef: string) =>
    prisma.refund.findFirstOrThrow({
      where: { merchantOrder: { ref: subRef } },
    });
  const completeAtProvider = (providerRef: string, outcome = 'processed') =>
    api()
      .post(`/api/v1/dev/payments/sandbox/refunds/${providerRef}`)
      .send({ outcome })
      .expect(200);
  const orderStatus = async (ref: string) =>
    (await prisma.order.findUniqueOrThrow({ where: { ref } })).paymentStatus;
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
    refunds = app.get(RefundsService);
    provider = app.get<PaymentProvider>(PAYMENT_PROVIDER);
    const redis = app.get(RedisService).client;
    const keys = await redis.keys('rl:pay:*');
    if (keys.length) await redis.del(...keys);

    const audio = await prisma.category.findUniqueOrThrow({
      where: { slug: 'audio' },
    });
    for (const [key, price] of [
      ['a', 10_000],
      ['b', 4_000],
    ] as const) {
      const shop = await prisma.merchant.create({
        data: {
          slug: `refund-${key}-${tag}`,
          name: `Refund ${key} ${tag}`,
          city: 'Lagos',
          state: 'Lagos',
          status: 'APPROVED',
          verifiedAt: new Date(),
          deliveryRates: {
            create: [
              {
                state: 'Lagos',
                feeKobo: BigInt(naira(1_000)),
                etaText: '1 day',
              },
            ],
          },
        },
      });
      const product = await prisma.product.create({
        data: {
          merchantId: shop.id,
          categoryId: audio.id,
          name: `Refund Fixture ${key} ${tag}`,
          status: 'PUBLISHED',
        },
      });
      const variant = await prisma.variant.create({
        data: {
          productId: product.id,
          merchantId: shop.id,
          sku: `R-${key}-${tag}`,
          name: key,
          priceKobo: BigInt(naira(price)),
          stock: 1_000,
        },
      });
      shops[key] = {
        id: shop.id,
        variant: variant.id,
        product: product.id,
        auth: (await session(['MERCHANT'], shop.id)).auth,
      };
    }
    adminAuth = (await session(['ADMIN'])).auth;
  });

  afterEach(() => jest.restoreAllMocks());

  afterAll(async () => {
    await prisma.product.updateMany({
      where: { id: { in: [shops.a.product, shops.b.product] } },
      data: { status: 'ARCHIVED' },
    });
    await app.close();
  });

  it('sends a sub-order refund, confirms it with the provider, and marks the order partly refunded', async () => {
    const { c, ref } = await paidOrder();
    await reject(shops.b.auth, `${ref}-B`);
    const r = await refundFor(`${ref}-B`);
    expect(r).toMatchObject({
      status: 'PENDING',
      amountKobo: BigInt(naira(5_000)),
    });

    expect(await refunds.send(r.id)).toBe('processing');
    expect(await refunds.send(r.id)).toBe('skipped'); // claimed once only
    const sent = await refundFor(`${ref}-B`);
    expect(sent.status).toBe('PROCESSING');
    expect(sent.providerRef).toMatch(/^SBR-/);
    expect(await orderStatus(ref)).toBe('PAID'); // not until the provider confirms

    const hook = await completeAtProvider(sent.providerRef!);
    expect(
      (hook.body as { webhook: { outcome: string } }).webhook.outcome,
    ).toBe('succeeded');
    const done = await refundFor(`${ref}-B`);
    expect(done.status).toBe('SUCCEEDED');
    expect(done.completedAt).not.toBeNull();
    expect(await orderStatus(ref)).toBe('PARTIALLY_REFUNDED');
    expect(await lastMessage(c.phone)).toContain(
      'Your refund of ₦5,000 has been sent',
    );

    // A repeated webhook changes nothing.
    const again = await completeAtProvider(sent.providerRef!);
    expect(
      (again.body as { webhook: { duplicate: boolean } }).webhook.duplicate,
    ).toBe(true);

    // The customer sees it.
    const view = await api()
      .get(`/api/v1/orders/${ref}`)
      .set('Authorization', c.auth)
      .expect(200);
    const b = (view.body as { subOrders: { refunds: { status: string }[] }[] })
      .subOrders[1];
    expect(b.refunds[0].status).toBe('SUCCEEDED');
  });

  it('marks the order refunded once every part has been refunded', async () => {
    const { ref } = await paidOrder();
    await reject(shops.a.auth, `${ref}-A`);
    await reject(shops.b.auth, `${ref}-B`);
    for (const sub of ['A', 'B']) {
      const r = await refundFor(`${ref}-${sub}`);
      await refunds.send(r.id);
      await completeAtProvider((await refundFor(`${ref}-${sub}`)).providerRef!);
    }
    expect(await orderStatus(ref)).toBe('REFUNDED');
    const events = await prisma.orderEvent.findMany({
      where: { order: { ref }, field: 'PAYMENT', merchantOrderId: null },
      orderBy: { seq: 'asc' },
    });
    expect(events.map((e) => e.toStatus).slice(-2)).toEqual([
      'PARTIALLY_REFUNDED',
      'REFUNDED',
    ]);
  });

  it('retries a refusal with backoff, then gives up and alerts', async () => {
    const { c, ref } = await paidOrder(false);
    await reject(shops.a.auth, `${ref}-A`);
    const { id } = await refundFor(`${ref}-A`);
    const spy = jest
      .spyOn(provider, 'refund')
      .mockRejectedValue(
        new ProviderError('Payment provider rejected the request', true),
      );

    let now = Date.now();
    expect(await refunds.send(id, new Date(now))).toBe('retry_later');
    let r = await refundFor(`${ref}-A`);
    expect(r).toMatchObject({ status: 'PENDING', attempts: 1 });
    expect(r.notBefore.getTime()).toBeGreaterThan(now);
    // Not resent before the backoff has passed.
    expect(await refunds.send(id, new Date(now))).toBe('skipped');

    for (let i = 2; i <= MAX_ATTEMPTS; i++) {
      now = (await refundFor(`${ref}-A`)).notBefore.getTime();
      await refunds.send(id, new Date(now));
    }
    r = await refundFor(`${ref}-A`);
    expect(r.status).toBe('FAILED');
    expect(r.attempts).toBe(MAX_ATTEMPTS);
    expect(spy).toHaveBeenCalledTimes(MAX_ATTEMPTS);
    expect(await lastMessage(c.phone)).toContain('couldn’t send your refund');
  });

  it('never resends a refund when the provider gave no clear answer; an admin resolves it', async () => {
    const { ref } = await paidOrder(false);
    await reject(shops.a.auth, `${ref}-A`);
    const { id } = await refundFor(`${ref}-A`);
    jest
      .spyOn(provider, 'refund')
      .mockRejectedValueOnce(new ProviderError('timeout', false));

    expect(await refunds.send(id)).toBe('needs_review');
    expect((await refundFor(`${ref}-A`)).status).toBe('NEEDS_REVIEW');
    expect(await refunds.send(id, new Date(Date.now() + 60 * MIN))).toBe(
      'skipped',
    );

    // Only admins can act, and a reason is required.
    await api()
      .post(`/api/v1/admin/refunds/${id}/retry`)
      .set('Authorization', shops.a.auth)
      .send({ note: 'not mine to do' })
      .expect(403);
    await api().get('/api/v1/admin/refunds').expect(401);
    await api()
      .post(`/api/v1/admin/refunds/${id}/retry`)
      .set('Authorization', adminAuth)
      .send({})
      .expect(400);

    const list = await api()
      .get('/api/v1/admin/refunds?status=NEEDS_REVIEW')
      .set('Authorization', adminAuth)
      .expect(200);
    expect((list.body as { id: string }[]).map((x) => x.id)).toContain(id);

    const retried = await api()
      .post(`/api/v1/admin/refunds/${id}/retry`)
      .set('Authorization', adminAuth)
      .send({ note: 'Checked the dashboard: no refund exists' })
      .expect(200);
    expect((retried.body as { sent: string }).sent).toBe('processing');
    expect(
      await prisma.auditLog.count({
        where: { targetType: 'Refund', targetId: id, action: 'refund.retry' },
      }),
    ).toBe(1);
  });

  it('lets an admin link a refund the provider did create, then verifies it', async () => {
    const { ref } = await paidOrder(false);
    await reject(shops.a.auth, `${ref}-A`);
    const { id } = await refundFor(`${ref}-A`);
    // The provider created the refund, but its answer was lost.
    let createdAtProvider = '';
    const real = provider.refund.bind(provider);
    jest.spyOn(provider, 'refund').mockImplementationOnce(async (input) => {
      createdAtProvider = (await real(input)).providerRef;
      throw new ProviderError('socket hang up', false);
    });
    expect(await refunds.send(id)).toBe('needs_review');
    await completeAtProvider(createdAtProvider);

    const linked = await api()
      .post(`/api/v1/admin/refunds/${id}/link`)
      .set('Authorization', adminAuth)
      .send({
        providerRef: createdAtProvider,
        note: 'Found it in the dashboard',
      })
      .expect(200);
    expect((linked.body as { outcome: string }).outcome).toBe('succeeded');
    expect((await refundFor(`${ref}-A`)).status).toBe('SUCCEEDED');
    expect(await orderStatus(ref)).toBe('REFUNDED');
  });

  it('asks the provider itself when a confirmation webhook never arrives', async () => {
    const { ref } = await paidOrder(false);
    await reject(shops.a.auth, `${ref}-A`);
    const { id } = await refundFor(`${ref}-A`);
    await refunds.send(id);
    const { providerRef } = await refundFor(`${ref}-A`);
    // Processed at the provider, webhook lost.
    const redis = app.get(RedisService).client;
    const key = `sandbox:refund:${providerRef}`;
    const stored = JSON.parse((await redis.get(key))!) as object;
    await redis.set(
      key,
      JSON.stringify({ ...stored, status: 'processed' }),
      'KEEPTTL',
    );

    expect(await refunds.reconcile(id)).toBe('succeeded');
    expect(await orderStatus(ref)).toBe('REFUNDED');
  });

  it('refuses to refund more than was paid', async () => {
    const { ref } = await paidOrder(false);
    await reject(shops.a.auth, `${ref}-A`);
    const r = await refundFor(`${ref}-A`);
    const extra = await prisma.refund.create({
      data: {
        orderId: r.orderId,
        paymentId: r.paymentId,
        amountKobo: 100n,
        reason: 'test_overpay',
      },
    });
    await refunds.send(r.id);
    const spy = jest.spyOn(provider, 'refund');
    expect(await refunds.send(extra.id)).toBe('needs_review');
    expect(spy).not.toHaveBeenCalled();
  });

  it('holds a late-payment refund for the grace period, then refunds it in full', async () => {
    const [late, other] = [
      await session(['CUSTOMER']),
      await session(['CUSTOMER']),
    ];
    const variant = await prisma.variant.create({
      data: {
        productId: shops.a.product,
        merchantId: shops.a.id,
        sku: `R-LAST-${rnd()}`,
        name: 'last',
        priceKobo: BigInt(naira(2_000)),
        stock: 1,
      },
    });
    const buy = async (auth: string) => {
      await api()
        .post('/api/v1/cart/items')
        .set('Authorization', auth)
        .send({ variantId: variant.id, qty: 1 })
        .expect(200);
      return (
        (
          await api()
            .post('/api/v1/checkout/orders')
            .set('Authorization', auth)
            .send({
              idempotencyKey: randomUUID(),
              contactName: 'Late',
              address: { state: 'Lagos', area: 'Yaba', line: '1 Road' },
              paymentMethod: 'CARD',
              whatsappUpdates: true,
              expectedTotalKobo: naira(3_000),
            })
            .expect(201)
        ).body as { ref: string }
      ).ref;
    };
    const ref = await buy(late.auth);
    const reference = await startPayment(late.auth, ref);
    await prisma.order.update({
      where: { ref },
      data: { holdUntil: new Date(Date.now() - 1000) },
    });
    await sweepUntil(
      () => app.get(ReservationExpiryService).releaseExpired(),
      ref,
    );
    await buy(other.auth);
    await pay(reference);
    expect(await orderStatus(ref)).toBe('LATE_PAYMENT_REVIEW');

    const r = await prisma.refund.findFirstOrThrow({
      where: { order: { ref } },
    });
    expect(r.amountKobo).toBe(BigInt(naira(3_000)));
    expect(await refunds.send(r.id)).toBe('skipped'); // grace period
    expect(await refunds.send(r.id, new Date(Date.now() + 31 * MIN))).toBe(
      'processing',
    );
    await completeAtProvider(
      (await prisma.refund.findUniqueOrThrow({ where: { id: r.id } }))
        .providerRef!,
    );
    expect(await orderStatus(ref)).toBe('REFUNDED');
    expect(await lastMessage(late.phone)).toContain(
      'arrived after the items were no longer available',
    );
  });

  it('refunds a duplicate charge without changing the order', async () => {
    const { c, ref } = await placeOrder(false);
    const [first, second] = [
      await startPayment(c.auth, ref),
      await startPayment(c.auth, ref),
    ];
    await pay(first);
    await pay(second);
    const r = await prisma.refund.findFirstOrThrow({
      where: { order: { ref }, reason: 'duplicate_payment' },
      include: { payment: true },
    });
    expect(r.payment.reference).toBe(second);
    await refunds.send(r.id);
    await completeAtProvider(
      (await prisma.refund.findUniqueOrThrow({ where: { id: r.id } }))
        .providerRef!,
    );
    expect(await orderStatus(ref)).toBe('PAID');
  });
});
