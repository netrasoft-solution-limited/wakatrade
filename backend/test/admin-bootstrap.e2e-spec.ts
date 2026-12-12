/**
 * Hosted admin set-up: ADMIN_EMAIL becomes the administrator, who sets a
 * password with "Forgot password?", and the public sample admin is switched off.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { AdminBootstrap } from '../src/auth/admin-bootstrap.service';
import { SessionService } from '../src/auth/session.service';
import { hashPassword } from '../src/common/crypto';
import { configureApp } from '../src/main';
import { PrismaService } from '../src/prisma/prisma.service';
import { RedisService } from '../src/redis/redis.service';

const tag = Math.random().toString(36).slice(2, 7);

describe('Admin bootstrap', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const api = () => request(app.getHttpServer());
  const email = `Owner-${tag}@Example.test`;
  const demoEmail = `demo-admin-${tag}@example.test`;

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

  it('creates the admin, switches off the sample admin, and the admin sets a password by email', async () => {
    const demo = await prisma.user.create({
      data: {
        name: 'Demo Admin',
        email: demoEmail,
        emailVerifiedAt: new Date(),
        passwordHash: await hashPassword('public-demo-password'),
        roles: { create: [{ role: 'ADMIN' }] },
      },
    });
    const demoToken = (
      await app.get(SessionService).create(demo.id, 'password')
    ).token;

    const boot = app.get(AdminBootstrap);
    await boot.ensure(email, 'Abubakar', demoEmail);
    await boot.ensure(email, 'Abubakar', demoEmail); // every start: no duplicates

    const admin = await prisma.user.findUniqueOrThrow({
      where: { email: email.toLowerCase() },
      include: { roles: true },
    });
    expect(admin.roles.map((r) => r.role)).toEqual(['ADMIN']);
    expect(admin.emailVerifiedAt).not.toBeNull();

    // The sample admin: no admin role, old password and sessions don't work.
    const after = await prisma.user.findUniqueOrThrow({
      where: { id: demo.id },
      include: { roles: true },
    });
    expect(after.roles).toEqual([]);
    await api()
      .get('/api/v1/admin/support/cases')
      .set('Authorization', `Bearer ${demoToken}`)
      .expect(401);
    await api()
      .post('/api/v1/auth/login')
      .send({ email: demoEmail, password: 'public-demo-password' })
      .expect(401);

    // The new admin sets a password with the emailed code, then signs in.
    await api()
      .post('/api/v1/auth/password/forgot')
      .send({ email })
      .expect(202);
    const mail = (
      await api()
        .get('/api/v1/dev/email/messages')
        .query({ email: email.toLowerCase(), limit: 5 })
        .expect(200)
    ).body as { kind: string; body: { text: string } }[];
    const code = mail
      .find((m) => m.kind === 'reset_password')
      ?.body.text.match(/\b\d{6}\b/)?.[0];
    expect(code).toBeDefined();
    await api()
      .post('/api/v1/auth/password/reset')
      .send({ email, code, password: 'my-own-strong-password' })
      .expect(200);
    const login = await api()
      .post('/api/v1/auth/login')
      .send({ email, password: 'my-own-strong-password' })
      .expect(200);
    const token = (login.body as { token?: string }).token;
    const cookie = login.headers['set-cookie'];
    const req = api().get('/api/v1/admin/support/cases');
    if (token) req.set('Authorization', `Bearer ${token}`);
    else req.set('Cookie', cookie);
    await req.expect(200);
  });
});
