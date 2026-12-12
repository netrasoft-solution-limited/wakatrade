/**
 * Merchant sign-up with email verification, admin approval (PRD §8.1, §9),
 * staff sign-in rules and password reset by email.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { SessionService } from '../src/auth/session.service';
import { UsersService } from '../src/auth/users.service';
import { hashPassword } from '../src/common/crypto';
import { configureApp } from '../src/main';
import { PrismaService } from '../src/prisma/prisma.service';
import { RedisService } from '../src/redis/redis.service';

const rnd = () => String(Math.floor(Math.random() * 1e7)).padStart(7, '0');
const tag = Math.random().toString(36).slice(2, 7);

type Mail = { kind: string; body: { subject: string; text: string } };

describe('Merchant sign-up, approval and password reset', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let adminAuth = '';
  const api = () => request(app.getHttpServer());

  /** A signed-in customer with a verified phone (as after WhatsApp or SMS sign-in). */
  async function customer(name = 'Chioma Obi') {
    const phone = `+234806${rnd()}`;
    const user = await app
      .get(UsersService)
      .customerForVerifiedPhone(phone, name);
    const { token } = await app.get(SessionService).create(user.id, 'sms_otp');
    return { id: user.id, phone, auth: `Bearer ${token}` };
  }

  const inbox = async (email: string) =>
    (
      await api()
        .get('/api/v1/dev/email/messages')
        .query({ email, limit: 20 })
        .expect(200)
    ).body as Mail[];
  const codeIn = (mails: Mail[], kind: string) =>
    mails.find((m) => m.kind === kind)?.body.text.match(/\b\d{6}\b/)?.[0];

  const application = (email: string, code: string, extra = {}) => ({
    businessName: `Mama Chi Fabrics ${tag}`,
    sells: 'Ankara and lace fabrics',
    state: 'Anambra',
    city: 'Onitsha',
    businessAddress: '14 Main Market Road, Onitsha',
    offersPickup: true,
    cacNumber: 'bn 1234567',
    ownerName: 'Chioma Obi',
    email,
    emailCode: code,
    password: 'a-long-enough-password',
    ...extra,
  });

  /** Requests a verification code for `email` and returns it. */
  async function verificationCode(auth: string, email: string) {
    await api()
      .post('/api/v1/auth/email/code')
      .set('Authorization', auth)
      .send({ email })
      .expect(202);
    return codeIn(await inbox(email), 'verify_email')!;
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

    const admin = await prisma.user.create({
      data: {
        name: `Admin ${tag}`,
        email: `admin-${tag}@example.test`,
        emailVerifiedAt: new Date(),
        roles: { create: [{ role: 'ADMIN' }] },
      },
    });
    const { token } = await app
      .get(SessionService)
      .create(admin.id, 'password');
    adminAuth = `Bearer ${token}`;
  });

  afterAll(() => app.close());

  it('signs up with a verified email, waits for approval, then can publish', async () => {
    const c = await customer();
    const email = `chioma-${tag}@example.test`;

    // The email must be proven first.
    await api()
      .post('/api/v1/merchant/applications')
      .set('Authorization', c.auth)
      .send(application(email, '000000'))
      .expect(401);
    const code = await verificationCode(c.auth, email);
    expect(code).toMatch(/^\d{6}$/);
    const wrong = code === '111111' ? '222222' : '111111';
    await api()
      .post('/api/v1/merchant/applications')
      .set('Authorization', c.auth)
      .send(application(email, wrong))
      .expect(401);
    // Bad input is refused before anything is checked.
    await api()
      .post('/api/v1/merchant/applications')
      .set('Authorization', c.auth)
      .send(application(email, code, { password: 'short', state: 'Gotham' }))
      .expect(400);

    const res = await api()
      .post('/api/v1/merchant/applications')
      .set('Authorization', c.auth)
      .send(application(email, code))
      .expect(201);
    expect(res.body).toMatchObject({
      status: 'PENDING_VERIFICATION',
      slug: `mama-chi-fabrics-${tag}`,
      cacNumber: 'BN 1234567',
      pickupAddress: '14 Main Market Road, Onitsha',
      contactEmail: email,
      contactPhone: c.phone,
      team: [{ role: 'OWNER', emailVerified: true, phoneVerified: true }],
    });
    const merchantId = (res.body as { id: string }).id;
    expect(codeIn(await inbox(email), 'verify_email')).toBeDefined();
    expect((await inbox(email)).map((m) => m.kind)).toContain(
      'merchant_applied',
    );

    // The code was single use; one store per person.
    await api()
      .post('/api/v1/merchant/applications')
      .set('Authorization', c.auth)
      .send(application(email, code))
      .expect(409);

    // A phone session can't open Seller Centre, even for a merchant.
    const blocked = await api()
      .get('/api/v1/merchant/products')
      .set('Authorization', c.auth)
      .expect(401);
    expect(blocked.body).toMatchObject({ code: 'STAFF_SIGN_IN_REQUIRED' });

    // Staff sign-in with the new email and password works.
    const login = await api()
      .post('/api/v1/auth/login')
      .send({ email, password: 'a-long-enough-password' })
      .expect(200);
    expect(
      (login.body as { user: { merchants: unknown[] } }).user.merchants,
    ).toEqual([
      expect.objectContaining({
        status: 'PENDING_VERIFICATION',
        role: 'OWNER',
      }),
    ]);
    const staff = login.headers['set-cookie'] as unknown as string[];

    // Drafts are fine while pending; submitting for review is not.
    const draft = await api()
      .post('/api/v1/merchant/products')
      .set('Cookie', staff)
      .send({
        name: `Wax Print Ankara ${tag}`,
        description:
          'Six yards of bright cotton wax print, ideal for owambe outfits.',
        category: 'audio',
        images: ['https://images.example.com/ankara.jpg'],
        variants: [
          {
            name: '6 yards',
            sku: `ANK-${tag}`,
            priceKobo: 1_500_000,
            stock: 10,
          },
        ],
      });
    expect(draft.status).toBe(201);
    const productId = (draft.body as { id: string }).id;
    const early = await api()
      .post(`/api/v1/merchant/products/${productId}/submit`)
      .set('Cookie', staff);
    expect(early.status).toBeGreaterThanOrEqual(400);

    // Admin review.
    const queue = await api()
      .get('/api/v1/admin/merchants')
      .query({ status: 'PENDING_VERIFICATION' })
      .set('Authorization', adminAuth)
      .expect(200);
    expect(
      (queue.body as { items: { id: string }[] }).items.map((m) => m.id),
    ).toContain(merchantId);
    await api()
      .post(`/api/v1/admin/merchants/${merchantId}/reject`)
      .set('Authorization', adminAuth)
      .send({ reason: 'no' })
      .expect(400); // a reason must say something
    const approved = await api()
      .post(`/api/v1/admin/merchants/${merchantId}/approve`)
      .set('Authorization', adminAuth)
      .send({ note: 'Welcome aboard' })
      .expect(200);
    expect(approved.body).toMatchObject({
      status: 'APPROVED',
      reviewedBy: `Admin ${tag}`,
      reviewNote: 'Welcome aboard',
    });
    await api()
      .post(`/api/v1/admin/merchants/${merchantId}/approve`)
      .set('Authorization', adminAuth)
      .send({})
      .expect(409);

    // Told by email and WhatsApp; the decision is audited.
    expect((await inbox(email)).map((m) => m.kind)).toContain(
      'merchant_approved',
    );
    const wa = await api()
      .get('/api/v1/dev/whatsapp/messages')
      .query({ phone: c.phone })
      .expect(200);
    expect(JSON.stringify(wa.body)).toContain('is approved on WakaTrade');
    const audit = await prisma.auditLog.findMany({
      where: { targetType: 'Merchant', targetId: merchantId },
      orderBy: { createdAt: 'asc' },
    });
    expect(audit.map((a) => a.action)).toEqual([
      'merchant.applied',
      'merchant.approved',
    ]);

    // Now the listing can go to review.
    await api()
      .post(`/api/v1/merchant/products/${productId}/submit`)
      .set('Cookie', staff)
      .expect((r) => expect(r.status).toBeLessThan(300));
  });

  it('keeps emails unique, names unique, and admin pages for admins', async () => {
    const a = await customer('Bayo One');
    const b = await customer('Bayo Two');
    const email = `bayo-${tag}@example.test`;
    const code = await verificationCode(a.auth, email);
    await api()
      .post('/api/v1/merchant/applications')
      .set('Authorization', a.auth)
      .send(application(email, code, { businessName: `Bayo Gadgets ${tag}` }))
      .expect(201);

    // Someone else can't take the same email.
    const taken = await api()
      .post('/api/v1/auth/email/code')
      .set('Authorization', b.auth)
      .send({ email })
      .expect(409);
    expect(taken.body).toMatchObject({ code: 'EMAIL_IN_USE' });

    // Same business name: a different store address (slug) is chosen.
    const email2 = `bayo2-${tag}@example.test`;
    const code2 = await verificationCode(b.auth, email2);
    const second = await api()
      .post('/api/v1/merchant/applications')
      .set('Authorization', b.auth)
      .send(application(email2, code2, { businessName: `Bayo Gadgets ${tag}` }))
      .expect(201);
    expect((second.body as { slug: string }).slug).toMatch(
      new RegExp(`^bayo-gadgets-${tag}-[a-z0-9]{4}$`),
    );

    // Reject needs a reason and tells the applicant.
    const rejected = await api()
      .post(
        `/api/v1/admin/merchants/${(second.body as { id: string }).id}/reject`,
      )
      .set('Authorization', adminAuth)
      .send({ reason: 'Please add a CAC certificate or a valid ID.' })
      .expect(200);
    expect(rejected.body).toMatchObject({ status: 'REJECTED' });
    expect((await inbox(email2)).map((m) => m.kind)).toContain(
      'merchant_rejected',
    );

    // Customers and merchants can't use the admin queue.
    await api()
      .get('/api/v1/admin/merchants')
      .set('Authorization', a.auth)
      .expect(403);
  });

  it('resets a password by email code and signs out everywhere', async () => {
    const email = `reset-${tag}@example.test`;
    const user = await prisma.user.create({
      data: {
        name: 'Reset Tester',
        email,
        emailVerifiedAt: new Date(),
        passwordHash: await hashPassword('old-password-123'),
        roles: { create: [{ role: 'MERCHANT' }] },
      },
    });
    const { token } = await app.get(SessionService).create(user.id, 'password');
    const old = `Bearer ${token}`;
    await api().get('/api/v1/auth/me').set('Authorization', old).expect(200);

    // Same answer for an unknown address, and no email is sent to it.
    const unknown = await api()
      .post('/api/v1/auth/password/forgot')
      .send({ email: `nobody-${tag}@example.test` })
      .expect(202);
    const known = await api()
      .post('/api/v1/auth/password/forgot')
      .send({ email })
      .expect(202);
    expect(known.body).toEqual(unknown.body);
    expect(await inbox(`nobody-${tag}@example.test`)).toEqual([]);
    const code = codeIn(await inbox(email), 'reset_password')!;

    await api()
      .post('/api/v1/auth/password/reset')
      .send({
        email,
        code: code === '123456' ? '654321' : '123456',
        password: 'new-password-456',
      })
      .expect(401);
    await api()
      .post('/api/v1/auth/password/reset')
      .send({ email, code, password: 'new-password-456' })
      .expect(200);
    // Single use.
    await api()
      .post('/api/v1/auth/password/reset')
      .send({ email, code, password: 'another-password-789' })
      .expect(401);

    await api().get('/api/v1/auth/me').set('Authorization', old).expect(401);
    await api()
      .post('/api/v1/auth/login')
      .send({ email, password: 'old-password-123' })
      .expect(401);
    await api()
      .post('/api/v1/auth/login')
      .send({ email, password: 'new-password-456' })
      .expect(200);
    expect((await inbox(email)).map((m) => m.kind)).toContain(
      'password_changed',
    );
  });

  it('refuses staff sign-in for an email that was never verified', async () => {
    const email = `unverified-${tag}@example.test`;
    await prisma.user.create({
      data: {
        name: 'Unverified',
        email,
        passwordHash: await hashPassword('some-password-123'),
        roles: { create: [{ role: 'MERCHANT' }] },
      },
    });
    await api()
      .post('/api/v1/auth/login')
      .send({ email, password: 'some-password-123' })
      .expect(401);
  });
});
