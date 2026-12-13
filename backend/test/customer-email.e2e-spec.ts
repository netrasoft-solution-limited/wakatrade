/**
 * Customers sign in (and up) on the website with an email and a 6-digit code
 * each time; checkout takes the delivery phone number.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/main';
import { PrismaService } from '../src/prisma/prisma.service';
import { RedisService } from '../src/redis/redis.service';

const tag = Math.random().toString(36).slice(2, 7);
const naira = (n: number) => n * 100;
type Mail = { kind: string; body: { text: string } };

describe('Customer email sign-in', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const api = () => request(app.getHttpServer());
  let variant = '';
  let merchantId = '';

  const codeFor = async (email: string) => {
    const mails = (
      await api()
        .get('/api/v1/dev/email/messages')
        .query({ email, limit: 10 })
        .expect(200)
    ).body as Mail[];
    return mails
      .find((m) => m.kind === 'sign_in')
      ?.body.text.match(/\b\d{6}\b/)?.[0];
  };
  const signIn = async (email: string, name?: string) => {
    await api().post('/api/v1/auth/email/start').send({ email }).expect(202);
    const res = await api()
      .post('/api/v1/auth/email/verify')
      .send({ email, code: await codeFor(email.toLowerCase()), name })
      .expect(200);
    return {
      cookie: res.headers['set-cookie'] as unknown as string[],
      body: res.body as {
        user: {
          id: string;
          name: string;
          email: string;
          phone: string | null;
          roles: string[];
          sessionMethod: string;
        };
      },
    };
  };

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
        slug: `email-shop-${tag}`,
        name: `Email Shop ${tag}`,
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
    merchantId = m.id;
    const audio = await prisma.category.findUniqueOrThrow({
      where: { slug: 'audio' },
    });
    const p = await prisma.product.create({
      data: {
        merchantId: m.id,
        categoryId: audio.id,
        name: `Email item ${tag}`,
        status: 'PUBLISHED',
      },
    });
    variant = (
      await prisma.variant.create({
        data: {
          productId: p.id,
          merchantId: m.id,
          sku: `EM-${tag}`,
          name: 'Default',
          priceKobo: BigInt(naira(5_000)),
          stock: 10,
        },
      })
    ).id;
  });

  afterAll(async () => {
    await prisma.product.updateMany({
      where: { merchantId },
      data: { status: 'ARCHIVED' },
    });
    await app.close();
  });

  it('signs up with an email code, then signs in again with a new code', async () => {
    const email = `Buyer-${tag}@Example.test`;
    await api()
      .post('/api/v1/auth/email/start')
      .send({ email: 'nope' })
      .expect(400);
    const first = await signIn(email, 'Amaka Eze');
    expect(first.body.user).toMatchObject({
      email: email.toLowerCase(),
      name: 'Amaka Eze',
      phone: null,
      roles: ['CUSTOMER'],
      sessionMethod: 'email_code',
    });
    await api().get('/api/v1/orders').set('Cookie', first.cookie).expect(200);

    // A wrong code fails; a code works once.
    await api().post('/api/v1/auth/email/start').send({ email }).expect(202);
    const code = await codeFor(email.toLowerCase());
    await api()
      .post('/api/v1/auth/email/verify')
      .send({ email, code: code === '000000' ? '111111' : '000000' })
      .expect(401);
    const again = await api()
      .post('/api/v1/auth/email/verify')
      .send({ email, code })
      .expect(200);
    expect(
      (again.body as { user: { id: string; name: string } }).user,
    ).toMatchObject({ id: first.body.user.id, name: 'Amaka Eze' });
    await api()
      .post('/api/v1/auth/email/verify')
      .send({ email, code })
      .expect(401);

    // A customer session can't open Seller Centre or admin.
    await api()
      .get('/api/v1/merchant/settings')
      .set('Cookie', first.cookie)
      .expect(403);
  });

  it('asks for the delivery phone at checkout and uses it for the order', async () => {
    const { cookie } = await signIn(`order-${tag}@example.test`, 'Tunde Bello');
    await api()
      .post('/api/v1/cart/items')
      .set('Cookie', cookie)
      .send({ variantId: variant, qty: 1 })
      .expect(200);
    const order = (extra: object) =>
      api()
        .post('/api/v1/checkout/orders')
        .set('Cookie', cookie)
        .send({
          idempotencyKey: randomUUID(),
          contactName: 'Tunde Bello',
          address: { state: 'Lagos', area: 'Yaba', line: '1 Road' },
          paymentMethod: 'CARD',
          whatsappUpdates: true,
          expectedTotalKobo: naira(6_000),
          ...extra,
        });
    const missing = await order({}).expect(400);
    expect((missing.body as { code: string }).code).toBe('PHONE_REQUIRED');
    await order({ contactPhone: '12345' }).expect(400);
    const ok = await order({ contactPhone: '0803 555 0142' }).expect(201);
    expect((ok.body as { contact: { phone: string } }).contact.phone).toBe(
      '+2348035550142',
    );
  });

  it('refuses blocked accounts', async () => {
    const email = `blocked-${tag}@example.test`;
    const { body } = await signIn(email);
    await prisma.user.update({
      where: { id: body.user.id },
      data: { blockedAt: new Date(), blockedReason: 'Test' },
    });
    await api().post('/api/v1/auth/email/start').send({ email }).expect(202);
    const res = await api()
      .post('/api/v1/auth/email/verify')
      .send({ email, code: await codeFor(email) })
      .expect(403);
    expect((res.body as { code: string }).code).toBe('ACCOUNT_BLOCKED');
  });
});
