/**
 * Seller payouts: money becomes payable 3 days after delivery; payouts are
 * prepared per store, approved by an admin, sent through the (sandbox) payment
 * provider, and only marked paid on the provider's answer. Failures, bank
 * reversals and held-back payouts return the money to the store's balance.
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
import { PayoutsService, runDate } from '../src/payments/payouts.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { RedisService } from '../src/redis/redis.service';
import { staffAuth } from './agent-fixtures';

const naira = (n: number) => n * 100;
const rnd = () => String(Math.floor(Math.random() * 1e7)).padStart(7, '0');
const tag = Math.random().toString(36).slice(2, 7);
const DAY = 86_400_000;

type PrepareResult = {
  created: { ref: string; store: string; amountKobo: number }[];
  skipped: { store: string; reason: string }[];
};

describe('Seller payouts', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const api = () => request(app.getHttpServer());
  let admin = '';
  const shop = { id: '', name: '', slug: '', owner: '', variant: '' };
  const noAccount = { id: '', name: '', variant: '', owner: '' };

  async function makeShop(key: string, withAccount: boolean) {
    const m = await prisma.merchant.create({
      data: {
        slug: `pay-${key}-${tag}`,
        name: `Payout ${key} ${tag}`,
        city: 'Lagos',
        state: 'Lagos',
        status: 'APPROVED',
        verifiedAt: new Date(),
        ...(withAccount
          ? {
              payoutBankCode: '058',
              payoutBankName: 'Guaranty Trust Bank',
              payoutAccountNumber: `01${rnd()}9`.slice(0, 10),
              payoutAccountName: 'SANDBOX ACCOUNT',
              payoutVerifiedAt: new Date(),
            }
          : {}),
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
        name: `Payout item ${key} ${tag}`,
        status: 'PUBLISHED',
      },
    });
    const v = await prisma.variant.create({
      data: {
        productId: p.id,
        merchantId: m.id,
        sku: `PO-${rnd()}`,
        name: 'Default',
        priceKobo: BigInt(naira(10_000)),
        stock: 100,
      },
    });
    const owner = await prisma.user.create({
      data: {
        name: `Payout owner ${key}`,
        email: `pay-${key}-${tag}@example.test`,
        roles: { create: [{ role: 'MERCHANT' }] },
        memberships: { create: [{ merchantId: m.id, role: 'OWNER' }] },
      },
    });
    return {
      id: m.id,
      name: m.name,
      slug: m.slug,
      variant: v.id,
      owner: `Bearer ${(await app.get(SessionService).create(owner.id, 'password')).token}`,
    };
  }

  /** Buys, pays, accepts, dispatches and delivers one item; delivery backdated by `daysAgo`. */
  async function deliveredOrder(
    s: { variant: string; owner: string },
    daysAgo: number,
  ) {
    const u = await app
      .get(UsersService)
      .customerForVerifiedPhone(`+234806${rnd()}`, 'Payout Buyer');
    const auth = `Bearer ${(await app.get(SessionService).create(u.id, 'sms_otp')).token}`;
    await api()
      .post('/api/v1/cart/items')
      .set('Authorization', auth)
      .send({ variantId: s.variant, qty: 1 })
      .expect(200);
    const o = await api()
      .post('/api/v1/checkout/orders')
      .set('Authorization', auth)
      .send({
        idempotencyKey: randomUUID(),
        contactName: 'Payout Buyer',
        address: { state: 'Lagos', area: 'Yaba', line: '1 Road' },
        paymentMethod: 'CARD',
        whatsappUpdates: false,
        expectedTotalKobo: naira(11_000),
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
    const sub = `${ref}-A`;
    const act = (a: string, body: object = {}) =>
      api()
        .post(`/api/v1/merchant/orders/${sub}/${a}`)
        .set('Authorization', s.owner)
        .send(body)
        .expect(200);
    await act('accept');
    await act('dispatch', { courier: 'GIG Logistics' });
    await act('deliver');
    await prisma.merchantOrder.update({
      where: { ref: sub },
      data: { deliveredAt: new Date(Date.now() - daysAgo * DAY) },
    });
    const entries = await prisma.ledgerEntry.findMany({
      where: { merchantOrder: { ref: sub } },
    });
    return { sub, net: entries.reduce((t, e) => t + Number(e.amountKobo), 0) };
  }

  const prepare = async () =>
    (
      await api()
        .post('/api/v1/admin/payouts/prepare')
        .set('Authorization', admin)
        .expect(200)
    ).body as PrepareResult;
  const mine = (r: PrepareResult, name: string) =>
    r.created.find((c) => c.store === name);
  const payout = (ref: string) =>
    prisma.payout.findUniqueOrThrow({ where: { ref } });
  const approve = async (ref: string) =>
    (
      await api()
        .post('/api/v1/admin/payouts/approve')
        .set('Authorization', admin)
        .send({ ids: [(await payout(ref)).id], note: 'Weekly run checked' })
        .expect(200)
    ).body as { ref: string; status: string; note: string | null }[];
  const settle = (ref: string, outcome: 'success' | 'failed' | 'reversed') =>
    api()
      .post(`/api/v1/dev/payments/sandbox/transfers/${ref.toLowerCase()}`)
      .send({ outcome })
      .expect(200);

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
    Object.assign(shop, await makeShop('a', true));
    Object.assign(noAccount, await makeShop('b', false));
  });

  afterAll(async () => {
    // Leave nothing waiting for approval in the shared database.
    await prisma.payout.updateMany({
      where: {
        merchantId: { in: [shop.id, noAccount.id] },
        status: { in: ['SCHEDULED', 'PROCESSING'] },
      },
      data: { status: 'CANCELLED', note: 'Test cleanup' },
    });
    await prisma.product.updateMany({
      where: { merchantId: { in: [shop.id, noAccount.id] } },
      data: { status: 'ARCHIVED' },
    });
    await app.close();
  });

  it('works out the payout week in Lagos time', () => {
    // Sunday 23:30 Lagos is still the previous week; Monday 00:30 Lagos starts a new one.
    expect(runDate(new Date('2026-12-13T22:30:00Z')).toISOString()).toBe(
      '2026-12-06T23:00:00.000Z',
    );
    expect(runDate(new Date('2026-12-13T23:30:00Z')).toISOString()).toBe(
      '2026-12-13T23:00:00.000Z',
    );
  });

  it('pays only what has been delivered for 3 days, after approval, once Paystack confirms', async () => {
    const recent = await deliveredOrder(shop, 1); // not payable yet
    const due = await deliveredOrder(shop, 4);
    await deliveredOrder(noAccount, 4);

    const run = await prepare();
    const p = mine(run, shop.name)!;
    expect(p.amountKobo).toBe(due.net);
    expect(run.skipped).toContainEqual(
      expect.objectContaining({
        store: noAccount.name,
        reason: 'No verified payout bank account',
      }),
    );
    const recentEntries = await prisma.ledgerEntry.findMany({
      where: { merchantOrder: { ref: recent.sub } },
    });
    expect(
      recentEntries.every((e) => e.status === 'PENDING' && e.payoutId === null),
    ).toBe(true);

    // Nothing moves until an admin approves.
    expect((await payout(p.ref)).status).toBe('SCHEDULED');
    await api()
      .post('/api/v1/admin/payouts/approve')
      .set('Authorization', shop.owner)
      .send({ ids: [randomUUID()] })
      .expect(403);
    const sent = await approve(p.ref);
    expect(sent[0]).toMatchObject({ ref: p.ref, status: 'PROCESSING' });
    expect((await approve(p.ref))[0].note).toBe('Not waiting for approval'); // no double send

    await settle(p.ref, 'success');
    const paid = await payout(p.ref);
    expect(paid.status).toBe('PAID');
    expect(paid.transferCode).toMatch(/^TRF_/);
    const linked = await prisma.ledgerEntry.findMany({
      where: { payoutId: paid.id },
    });
    expect(
      linked
        .filter((e) => e.type !== 'PAYOUT')
        .every((e) => e.status === 'PAID_OUT'),
    ).toBe(true);
    expect(linked.find((e) => e.type === 'PAYOUT')?.amountKobo).toBe(
      BigInt(-due.net),
    );
    expect(
      await prisma.notification.count({
        where: { merchantId: shop.id, kind: 'payout_paid' },
      }),
    ).toBe(1);

    // A repeated webhook changes nothing.
    await settle(p.ref, 'success');
    expect(
      await prisma.ledgerEntry.count({
        where: { payoutId: paid.id, type: 'PAYOUT' },
      }),
    ).toBe(1);

    // The seller sees it.
    const fin = (
      await api()
        .get('/api/v1/merchant/finance')
        .set('Authorization', shop.owner)
        .expect(200)
    ).body as {
      balances: { paidOutKobo: number };
      payouts: { ref: string; status: string }[];
    };
    expect(fin.balances.paidOutKobo).toBe(due.net);
    expect(fin.payouts).toContainEqual(
      expect.objectContaining({ ref: p.ref, status: 'PAID' }),
    );

    // Nothing left to pay this store until the recent order passes 3 days.
    expect(mine(await prepare(), shop.name)).toBeUndefined();
  });

  it('returns the money to the balance when a transfer fails, and pays it in the next run', async () => {
    const o = await deliveredOrder(shop, 5);
    const first = mine(await prepare(), shop.name)!;
    await approve(first.ref);
    await settle(first.ref, 'failed');
    const failed = await payout(first.ref);
    expect(failed.status).toBe('FAILED');
    expect(failed.note).toContain('couldn’t complete');
    const entries = await prisma.ledgerEntry.findMany({
      where: { merchantOrder: { ref: o.sub } },
    });
    expect(
      entries.every((e) => e.status === 'READY' && e.payoutId === null),
    ).toBe(true);

    const second = mine(await prepare(), shop.name)!;
    expect(second.amountKobo).toBe(first.amountKobo);
    await approve(second.ref);
    await settle(second.ref, 'success');
    expect((await payout(second.ref)).status).toBe('PAID');
  });

  it('handles a bank returning a payout after it was paid', async () => {
    await deliveredOrder(shop, 6);
    const p = mine(await prepare(), shop.name)!;
    await approve(p.ref);
    await settle(p.ref, 'success');
    await settle(p.ref, 'reversed');
    const r = await payout(p.ref);
    expect(r.status).toBe('FAILED');
    expect(r.note).toContain('returned');
    expect(
      (
        await prisma.ledgerEntry.findFirstOrThrow({
          where: { payoutId: r.id, type: 'PAYOUT' },
        })
      ).status,
    ).toBe('REVERSED');
    expect(
      await prisma.notification.count({
        where: { merchantId: shop.id, kind: 'payout_returned' },
      }),
    ).toBe(1);
    // Owed again: included next time.
    expect(mine(await prepare(), shop.name)?.amountKobo).toBe(p.amountKobo);
    const again = await prisma.payout.findFirstOrThrow({
      where: { merchantId: shop.id, status: 'SCHEDULED' },
    });
    await api()
      .post(`/api/v1/admin/payouts/${again.id}/hold`)
      .set('Authorization', admin)
      .send({ note: 'Checking with the store first' })
      .expect(200);
    expect((await payout(again.ref)).status).toBe('CANCELLED');
  });

  it('won’t send to a bank account that changed after the payout was prepared, and skips suspended stores', async () => {
    const p = mine(await prepare(), shop.name)!; // the held-back money from before
    expect(p).toBeDefined();
    await prisma.merchant.update({
      where: { id: shop.id },
      data: { payoutAccountNumber: '0999999999', payoutRecipientCode: null },
    });
    const res = await approve(p.ref);
    expect(res[0].status).toBe('FAILED');
    expect(res[0].note).toContain('bank account changed');

    await prisma.merchant.update({
      where: { id: shop.id },
      data: {
        status: 'SUSPENDED',
        suspendedAt: new Date(),
        suspensionReason: 'Test',
      },
    });
    const run = await prepare();
    expect(mine(run, shop.name)).toBeUndefined();
    expect(run.skipped).toContainEqual(
      expect.objectContaining({
        store: shop.name,
        reason: 'Store is suspended',
      }),
    );
    await prisma.merchant.update({
      where: { id: shop.id },
      data: { status: 'APPROVED', suspendedAt: null, suspensionReason: null },
    });
  });

  it('runs the weekly preparation once, on Monday morning Lagos time', async () => {
    const svc = app.get(PayoutsService);
    // Only the timing is under test: don't touch real balances.
    const prep = jest.spyOn(svc, 'prepare').mockResolvedValue({
      scheduledFor: new Date(),
      created: [],
      skipped: [],
    });
    jest.spyOn(svc, 'releasePayable').mockResolvedValue(0);
    jest.spyOn(svc, 'checkInFlight').mockResolvedValue(0);
    const redis = app.get(RedisService).client;
    const monday9 = new Date('2027-01-04T08:00:00Z'); // 09:00 Lagos, Monday
    const runKey = `payout-run:${runDate(monday9).toISOString().slice(0, 10)}`;
    await redis.del(runKey);
    try {
      expect((await svc.sweep(monday9)).prepared).not.toBeNull();
      expect((await svc.sweep(monday9)).prepared).toBeNull(); // once a week
      expect(
        (await svc.sweep(new Date('2027-01-03T12:00:00Z'))).prepared,
      ).toBeNull(); // Sunday
      expect(
        (await svc.sweep(new Date('2027-01-11T06:00:00Z'))).prepared,
      ).toBeNull(); // Monday 07:00 Lagos
      expect(prep).toHaveBeenCalledTimes(1);
    } finally {
      jest.restoreAllMocks();
      await redis.del(runKey);
    }
  });

  it('shows admins the queue, payable balances and the rules', async () => {
    const res = await api()
      .get('/api/v1/admin/payouts')
      .set('Authorization', admin)
      .expect(200);
    const body = res.body as {
      rules: { payableAfterDays: number; minimumKobo: number };
      items: { ref: string }[];
    };
    expect(body.rules).toMatchObject({
      payableAfterDays: 3,
      minimumKobo: naira(1000),
    });
    expect(body.items.length).toBeGreaterThan(0);
    await api()
      .get('/api/v1/admin/payouts')
      .set('Authorization', shop.owner)
      .expect(403);
  });
});
