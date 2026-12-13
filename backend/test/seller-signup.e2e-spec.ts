/**
 * Selling on WakaTrade with just an email: a code to the address, then the
 * business details; no phone number. The owner is signed in to Seller Centre
 * straight away and the store waits for review.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/main';
import { PrismaService } from '../src/prisma/prisma.service';
import { RedisService } from '../src/redis/redis.service';

const tag = Math.random().toString(36).slice(2, 7);
type Mail = { kind: string; body: { text: string } };

describe('Seller sign-up with email', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const api = () => request(app.getHttpServer());

  const codeFor = async (email: string) => {
    const mails = (
      await api()
        .get('/api/v1/dev/email/messages')
        .query({ email, limit: 10 })
        .expect(200)
    ).body as Mail[];
    return mails
      .find((m) => m.kind === 'seller_signup')
      ?.body.text.match(/\b\d{6}\b/)?.[0];
  };
  const details = (email: string, emailCode: string, extra = {}) => ({
    businessName: `Ada Phones ${tag}`,
    sells: 'Phones and accessories',
    state: 'Lagos',
    city: 'Ikeja',
    businessAddress: '12 Computer Village, Ikeja',
    offersPickup: true,
    ownerName: 'Ada Obi',
    email,
    emailCode,
    password: 'a-long-enough-password',
    ...extra,
  });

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
  });

  afterAll(() => app.close());

  it('creates the account and store from an emailed code, no phone, and signs the owner in', async () => {
    const email = `Ada-${tag}@Example.test`;
    await api()
      .post('/api/v1/merchant/signup/code')
      .send({ email: 'not-an-email' })
      .expect(400);
    await api()
      .post('/api/v1/merchant/signup/code')
      .send({ email })
      .expect(202);
    const code = await codeFor(email.toLowerCase());
    expect(code).toMatch(/^\d{6}$/);

    const wrong = code === '000000' ? '111111' : '000000';
    await api()
      .post('/api/v1/merchant/signup')
      .send(details(email, wrong))
      .expect(401);
    const res = await api()
      .post('/api/v1/merchant/signup')
      .send(details(email, code!))
      .expect(201);
    expect(res.body).toMatchObject({
      status: 'PENDING_VERIFICATION',
      name: `Ada Phones ${tag}`,
    });
    const cookie = res.headers['set-cookie'];
    expect(cookie).toBeDefined();

    // Signed in to Seller Centre at once (a staff/password session).
    const me = await api()
      .get('/api/v1/auth/me')
      .set('Cookie', cookie)
      .expect(200);
    expect(me.body).toMatchObject({
      email: email.toLowerCase(),
      phone: null,
      roles: ['MERCHANT'],
      merchants: [
        expect.objectContaining({
          role: 'OWNER',
          status: 'PENDING_VERIFICATION',
        }),
      ],
    });
    await api()
      .get('/api/v1/merchant/settings')
      .set('Cookie', cookie)
      .expect(200);

    // The new-store checklist: pickup was offered, so delivery is done; the rest isn't.
    const setup = (
      await api()
        .get('/api/v1/merchant/settings/setup')
        .set('Cookie', cookie)
        .expect(200)
    ).body as { done: boolean; steps: { id: string; done: boolean }[] };
    expect(setup.done).toBe(false);
    expect(Object.fromEntries(setup.steps.map((x) => [x.id, x.done]))).toEqual({
      approved: false,
      product: false,
      delivery: true,
      payout: false,
      live: false,
    });

    // The code works once, and the email can't start a second account.
    await api()
      .post('/api/v1/merchant/signup')
      .send(details(email, code!))
      .expect(401);
    const again = await api()
      .post('/api/v1/merchant/signup/code')
      .send({ email })
      .expect(409);
    expect((again.body as { code: string }).code).toBe('EMAIL_HAS_ACCOUNT');

    // And they can sign in with the password later.
    await api()
      .post('/api/v1/auth/login')
      .send({ email, password: 'a-long-enough-password' })
      .expect(200);
  });

  it('takes over a shopper record that has the email but no password, once the code proves it', async () => {
    const email = `shopper-${tag}@example.test`;
    const shopper = await prisma.user.create({
      data: {
        name: 'Shopper',
        email,
        phone: `+234807${String(Date.now()).slice(-7)}`,
        roles: { create: [{ role: 'CUSTOMER' }] },
      },
    });
    await api()
      .post('/api/v1/merchant/signup/code')
      .send({ email })
      .expect(202);
    await api()
      .post('/api/v1/merchant/signup')
      .send(
        details(email, (await codeFor(email))!, {
          businessName: `Shopper Store ${tag}`,
        }),
      )
      .expect(201);
    const u = await prisma.user.findUniqueOrThrow({
      where: { id: shopper.id },
      include: { roles: true, memberships: true },
    });
    expect(u.roles.map((r) => r.role).sort()).toEqual(['CUSTOMER', 'MERCHANT']);
    expect(u.memberships).toHaveLength(1);
    // Their verified WhatsApp number is reused for order alerts.
    const store = await prisma.merchant.findUniqueOrThrow({
      where: { id: u.memberships[0].merchantId },
    });
    expect(store.contactPhone).toBe(shopper.phone);
  });

  it('refuses emails of WakaTrade staff', async () => {
    const email = `staff-${tag}@example.test`;
    await prisma.user.create({
      data: { name: 'Staff', email, roles: { create: [{ role: 'SUPPORT' }] } },
    });
    await api()
      .post('/api/v1/merchant/signup/code')
      .send({ email })
      .expect(409);
  });
});
