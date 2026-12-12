/**
 * Cart, quote, order placement, stock reservation and hold expiry.
 * Uses its own fixture merchants and products (archived afterwards), so the
 * seeded catalogue is never changed.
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
import { PrismaService } from '../src/prisma/prisma.service';

const naira = (n: number) => n * 100;
const tag = Math.random().toString(36).slice(2, 8);

type CartBody = {
  groups: {
    store: { slug: string };
    items: { variantId: string; qty: number; issue?: { kind: string } }[];
  }[];
  itemCount: number;
  subtotalKobo: number;
  hasIssues: boolean;
};
type QuoteBody = {
  groups: {
    store: { slug: string };
    method: string | null;
    deliveryFeeKobo: number;
  }[];
  grandTotalKobo: number;
  deliveryKobo: number;
  problems: string[];
  canPlaceOrder: boolean;
};
type OrderBody = {
  ref: string;
  paymentStatus: string;
  holdUntil: string;
  subOrders: {
    ref: string;
    method: string;
    items: Record<string, unknown>[];
  }[];
  totals: { grandTotalKobo: number };
};

describe('Cart and checkout', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const api = () => request(app.getHttpServer());

  const ids = {
    shop: '',
    ship: '',
    a1: '',
    a2: '',
    b1: '',
    productA: '',
    productB: '',
  };
  const slugs = { shop: `test-shop-${tag}`, ship: `test-ship-${tag}` };

  /** A signed-in customer with a verified phone; returns a Bearer header value. */
  async function customer() {
    const phone = `+234803${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`;
    const user = await app
      .get(UsersService)
      .customerForVerifiedPhone(phone, 'Test Buyer');
    const { token } = await app.get(SessionService).create(user.id, 'sms_otp');
    return { auth: `Bearer ${token}`, userId: user.id, phone };
  }

  const addItem = (auth: string, variantId: string, qty: number) =>
    api()
      .post('/api/v1/cart/items')
      .set('Authorization', auth)
      .send({ variantId, qty });

  const lagosOrder = (total: number, extra: Record<string, unknown> = {}) => ({
    idempotencyKey: randomUUID(),
    contactName: 'Test Buyer',
    address: { state: 'Lagos', area: 'Yaba', line: '1 Test Street' },
    paymentMethod: 'TRANSFER',
    whatsappUpdates: true,
    expectedTotalKobo: total,
    ...extra,
  });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);

    const audio = await prisma.category.findUniqueOrThrow({
      where: { slug: 'audio' },
    });
    const shop = await prisma.merchant.create({
      data: {
        slug: slugs.shop,
        name: `Test Shop ${tag}`,
        city: 'Lagos',
        state: 'Lagos',
        status: 'APPROVED',
        verifiedAt: new Date(),
        pickupAddress: 'Test pickup counter, Lagos',
        deliveryRates: {
          create: [
            { state: 'Lagos', feeKobo: BigInt(naira(1000)), etaText: '1 day' },
          ],
        },
      },
    });
    const ship = await prisma.merchant.create({
      data: {
        slug: slugs.ship,
        name: `Test Shipper ${tag}`,
        city: 'Lagos',
        state: 'Lagos',
        status: 'APPROVED',
        verifiedAt: new Date(),
        deliveryRates: {
          create: [
            { state: 'Lagos', feeKobo: BigInt(naira(2000)), etaText: '2 days' },
          ],
        },
      },
    });
    const productA = await prisma.product.create({
      data: {
        merchantId: shop.id,
        categoryId: audio.id,
        name: `Fixture Speaker ${tag}`,
        status: 'PUBLISHED',
      },
    });
    const productB = await prisma.product.create({
      data: {
        merchantId: ship.id,
        categoryId: audio.id,
        name: `Fixture Cable ${tag}`,
        status: 'PUBLISHED',
      },
    });
    const v = (
      productId: string,
      merchantId: string,
      sku: string,
      price: number,
      stock: number,
    ) =>
      prisma.variant.create({
        data: {
          productId,
          merchantId,
          sku: `${sku}-${tag}`,
          name: sku,
          priceKobo: BigInt(naira(price)),
          stock,
        },
      });
    Object.assign(ids, {
      shop: shop.id,
      ship: ship.id,
      productA: productA.id,
      productB: productB.id,
      a1: (await v(productA.id, shop.id, 'A1', 10_000, 5)).id,
      a2: (await v(productA.id, shop.id, 'A2', 5_000, 1)).id,
      b1: (await v(productB.id, ship.id, 'B1', 2_000, 10)).id,
    });
  });

  afterAll(async () => {
    // Keep history, but take fixtures out of the public catalogue.
    await prisma.product.updateMany({
      where: { id: { in: [ids.productA, ids.productB] } },
      data: { status: 'ARCHIVED' },
    });
    await app.close();
  });

  describe('cart', () => {
    it('gives a guest a cart cookie and merges it into the account on sign-in', async () => {
      const add = await api()
        .post('/api/v1/cart/items')
        .send({ variantId: ids.b1, qty: 2 })
        .expect(200);
      const cookie = (add.headers['set-cookie'] as unknown as string[])
        .find((c) => c.startsWith('wt_cart='))!
        .split(';')[0];
      expect((add.body as CartBody).itemCount).toBe(2);

      const c = await customer();
      await addItem(c.auth, ids.b1, 1).expect(200);
      const merged = await api()
        .get('/api/v1/cart')
        .set('Authorization', c.auth)
        .set('Cookie', cookie)
        .expect(200);
      expect((merged.body as CartBody).itemCount).toBe(3); // 1 + 2 from the guest cart
      expect(
        (merged.headers['set-cookie'] as unknown as string[]).some((h) =>
          h.startsWith('wt_cart=;'),
        ),
      ).toBe(true);

      const guestAfter = await api()
        .get('/api/v1/cart')
        .set('Cookie', cookie)
        .expect(200);
      expect((guestAfter.body as CartBody).itemCount).toBe(0);
    });

    it('validates additions against live stock and listing state', async () => {
      const c = await customer();
      await addItem(c.auth, ids.a1, 6).expect(409); // only 5 in stock
      await addItem(c.auth, ids.a1, 0).expect(400);
      await addItem(c.auth, 'not-a-uuid', 1).expect(400);
      await addItem(c.auth, randomUUID(), 1).expect(404);
      await addItem(c.auth, ids.a1, 5).expect(200);
      await addItem(c.auth, ids.a1, 1).expect(409); // would exceed stock
      await api()
        .patch(`/api/v1/cart/items/${ids.a1}`)
        .set('Authorization', c.auth)
        .send({ qty: 2 })
        .expect(200);
      const cart = (
        await api()
          .delete(`/api/v1/cart/items/${ids.a1}`)
          .set('Authorization', c.auth)
          .expect(200)
      ).body as CartBody;
      expect(cart.itemCount).toBe(0);
    });

    it('flags a price change and lets the customer accept it', async () => {
      const c = await customer();
      await addItem(c.auth, ids.a1, 1).expect(200);
      await prisma.variant.update({
        where: { id: ids.a1 },
        data: { priceKobo: BigInt(naira(11_000)) },
      });
      try {
        const cart = (
          await api()
            .get('/api/v1/cart')
            .set('Authorization', c.auth)
            .expect(200)
        ).body as CartBody;
        expect(cart.hasIssues).toBe(true);
        expect(cart.groups[0].items[0].issue).toMatchObject({
          kind: 'price',
          fromKobo: naira(10_000),
          toKobo: naira(11_000),
        });

        const blocked = await api()
          .post('/api/v1/checkout/orders')
          .set('Authorization', c.auth)
          .send(lagosOrder(naira(12_000)))
          .expect(409);
        expect((blocked.body as { code: string }).code).toBe('CART_CHANGED');

        const accepted = (
          await api()
            .post('/api/v1/cart/accept-changes')
            .set('Authorization', c.auth)
            .expect(200)
        ).body as CartBody;
        expect(accepted.hasIssues).toBe(false);
        expect(accepted.subtotalKobo).toBe(naira(11_000));
      } finally {
        await prisma.variant.update({
          where: { id: ids.a1 },
          data: { priceKobo: BigInt(naira(10_000)) },
        });
      }
    });
  });

  describe('quote', () => {
    it('quotes delivery per store and falls back to pickup where there is no delivery', async () => {
      const c = await customer();
      await addItem(c.auth, ids.a1, 1).expect(200);
      await addItem(c.auth, ids.b1, 2).expect(200);

      const lagos = (
        await api()
          .post('/api/v1/checkout/quote')
          .set('Authorization', c.auth)
          .send({ state: 'Lagos' })
          .expect(200)
      ).body as QuoteBody;
      expect(
        lagos.groups.map((g) => [g.store.slug, g.method, g.deliveryFeeKobo]),
      ).toEqual([
        [slugs.shop, 'DELIVERY', naira(1000)],
        [slugs.ship, 'DELIVERY', naira(2000)],
      ]);
      expect(lagos.grandTotalKobo).toBe(naira(10_000 + 4_000 + 1_000 + 2_000));
      expect(lagos.canPlaceOrder).toBe(true);

      const pickup = (
        await api()
          .post('/api/v1/checkout/quote')
          .set('Authorization', c.auth)
          .send({ state: 'Lagos', methods: { [slugs.shop]: 'PICKUP' } })
          .expect(200)
      ).body as QuoteBody;
      expect(pickup.deliveryKobo).toBe(naira(2000));

      const oyo = (
        await api()
          .post('/api/v1/checkout/quote')
          .set('Authorization', c.auth)
          .send({ state: 'Oyo' })
          .expect(200)
      ).body as QuoteBody;
      expect(oyo.groups[0].method).toBe('PICKUP'); // shop: no Oyo delivery, has pickup
      expect(oyo.groups[1].method).toBeNull(); // shipper: neither
      expect(oyo.canPlaceOrder).toBe(false);
      expect(oyo.problems[0]).toContain('doesn’t deliver to Oyo');

      await api()
        .post('/api/v1/checkout/quote')
        .set('Authorization', c.auth)
        .send({ state: 'Atlantis' })
        .expect(400);
    });
  });

  describe('placing orders', () => {
    it('creates a parent order and one sub-order per store, reserving stock', async () => {
      const c = await customer();
      await addItem(c.auth, ids.a1, 2).expect(200);
      await addItem(c.auth, ids.b1, 1).expect(200);
      const total = naira(20_000 + 2_000 + 1_000 + 2_000);
      const stockBefore = await prisma.variant.findUniqueOrThrow({
        where: { id: ids.a1 },
      });

      const wrong = await api()
        .post('/api/v1/checkout/orders')
        .set('Authorization', c.auth)
        .send(lagosOrder(total - 100))
        .expect(409);
      expect((wrong.body as { code: string }).code).toBe('TOTAL_CHANGED');

      await api()
        .post('/api/v1/checkout/orders')
        .set('Authorization', c.auth)
        .send(lagosOrder(total, { address: { state: 'Lagos', area: 'Yaba' } }))
        .expect(422);

      const body = lagosOrder(total);
      const res = await api()
        .post('/api/v1/checkout/orders')
        .set('Authorization', c.auth)
        .send(body)
        .expect(201);
      const order = res.body as OrderBody;
      expect(order.ref).toMatch(/^WT-\d{6}-[A-Z0-9]{6}$/);
      expect(order.paymentStatus).toBe('AWAITING_PAYMENT');
      expect(order.totals.grandTotalKobo).toBe(total);
      expect(order.subOrders.map((s) => s.ref)).toEqual([
        `${order.ref}-A`,
        `${order.ref}-B`,
      ]);
      const holdMinutes =
        (new Date(order.holdUntil).getTime() - Date.now()) / 60_000;
      expect(holdMinutes).toBeGreaterThan(58); // transfer: 60-minute hold
      expect(JSON.stringify(order)).not.toMatch(/commission/i);

      const stockAfter = await prisma.variant.findUniqueOrThrow({
        where: { id: ids.a1 },
      });
      expect(stockAfter.stock).toBe(stockBefore.stock - 2);
      const dbOrder = await prisma.order.findUniqueOrThrow({
        where: { ref: order.ref },
        include: {
          reservations: true,
          merchantOrders: { include: { items: true } },
        },
      });
      expect(dbOrder.reservations.every((r) => r.status === 'HELD')).toBe(true);
      const speaker = dbOrder.merchantOrders
        .flatMap((m) => m.items)
        .find((i) => i.variantId === ids.a1)!;
      expect(speaker.commissionRateBps).toBe(800); // Audio category rule
      expect(speaker.commissionKobo).toBe(BigInt(naira(1_600))); // 8% of ₦20,000

      const cart = (
        await api().get('/api/v1/cart').set('Authorization', c.auth).expect(200)
      ).body as CartBody;
      expect(cart.itemCount).toBe(0);

      // Retrying the same request returns the same order and changes nothing.
      const replay = await api()
        .post('/api/v1/checkout/orders')
        .set('Authorization', c.auth)
        .send(body)
        .expect(200);
      expect((replay.body as OrderBody).ref).toBe(order.ref);
      expect(
        await prisma.order.count({
          where: { idempotencyKey: body.idempotencyKey },
        }),
      ).toBe(1);
      expect(
        (await prisma.variant.findUniqueOrThrow({ where: { id: ids.a1 } }))
          .stock,
      ).toBe(stockAfter.stock);

      // Owner can read it; another customer can't even tell it exists.
      await api()
        .get(`/api/v1/orders/${order.ref}`)
        .set('Authorization', c.auth)
        .expect(200);
      const other = await customer();
      await api()
        .get(`/api/v1/orders/${order.ref}`)
        .set('Authorization', other.auth)
        .expect(404);
      const mine = (
        await api()
          .get('/api/v1/orders')
          .set('Authorization', c.auth)
          .expect(200)
      ).body as OrderBody[];
      expect(mine.map((o) => o.ref)).toContain(order.ref);
      await api().get('/api/v1/orders').expect(401);
    });

    it('sells the last unit to exactly one of two simultaneous buyers', async () => {
      const [x, y] = [await customer(), await customer()];
      await addItem(x.auth, ids.a2, 1).expect(200);
      await addItem(y.auth, ids.a2, 1).expect(200);
      const total = naira(5_000 + 1_000);
      const results = await Promise.all([
        api()
          .post('/api/v1/checkout/orders')
          .set('Authorization', x.auth)
          .send(lagosOrder(total)),
        api()
          .post('/api/v1/checkout/orders')
          .set('Authorization', y.auth)
          .send(lagosOrder(total)),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      const loser = results.find((r) => r.status === 409)!;
      // Caught by the reservation step (true race) or by the cart re-check if the
      // winner committed first. Either way it's refused and nothing is oversold.
      expect(['OUT_OF_STOCK', 'CART_CHANGED']).toContain(
        (loser.body as { code: string }).code,
      );
      expect(
        (await prisma.variant.findUniqueOrThrow({ where: { id: ids.a2 } }))
          .stock,
      ).toBe(0);
    });

    it('releases stock when the payment window expires, exactly once', async () => {
      const c = await customer();
      await addItem(c.auth, ids.b1, 3).expect(200);
      const order = (
        await api()
          .post('/api/v1/checkout/orders')
          .set('Authorization', c.auth)
          .send(lagosOrder(naira(6_000 + 2_000)))
          .expect(201)
      ).body as OrderBody;
      const before = (
        await prisma.variant.findUniqueOrThrow({ where: { id: ids.b1 } })
      ).stock;

      await prisma.order.update({
        where: { ref: order.ref },
        data: { holdUntil: new Date(Date.now() - 1000) },
      });
      const expiry = app.get(ReservationExpiryService);
      expect(
        await sweepUntil(() => expiry.releaseExpired(), order.ref),
      ).toContain(order.ref);
      expect(await expiry.releaseExpired()).not.toContain(order.ref);

      expect(
        (await prisma.variant.findUniqueOrThrow({ where: { id: ids.b1 } }))
          .stock,
      ).toBe(before + 3);
      const view = (
        await api()
          .get(`/api/v1/orders/${order.ref}`)
          .set('Authorization', c.auth)
          .expect(200)
      ).body as OrderBody & {
        subOrders: { fulfilmentStatus: string }[];
      };
      expect(view.paymentStatus).toBe('PAYMENT_FAILED');
      expect(view.subOrders[0].fulfilmentStatus).toBe('CANCELLED');
      const reservations = await prisma.stockReservation.findMany({
        where: { order: { ref: order.ref } },
      });
      expect(reservations.every((r) => r.status === 'RELEASED')).toBe(true);
    });

    it('only lets signed-in customers place orders', async () => {
      await api()
        .post('/api/v1/checkout/orders')
        .send(lagosOrder(100))
        .expect(401);
      const login = await api()
        .post('/api/v1/auth/login')
        .send({
          email: 'adaeze@gadgethub.example',
          password: 'wakatrade-dev-2026',
        })
        .expect(200);
      const merchantCookie = (
        login.headers['set-cookie'] as unknown as string[]
      )[0].split(';')[0];
      await api()
        .post('/api/v1/checkout/orders')
        .set('Cookie', merchantCookie)
        .send(lagosOrder(100))
        .expect(403);
    });
  });
});
