/**
 * Admin → Team: administrators invite WakaTrade staff by email, change roles and
 * remove people; there is always at least one administrator.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AdminTeamService } from '../src/admin-team/admin-team.module';
import { AppModule } from '../src/app.module';
import { SessionService } from '../src/auth/session.service';
import { configureApp } from '../src/main';
import { PrismaService } from '../src/prisma/prisma.service';
import { RedisService } from '../src/redis/redis.service';

const tag = Math.random().toString(36).slice(2, 7);

type Team = {
  members: { userId: string; email: string; role: string; you: boolean }[];
  invites: { id: string; email: string; role: string }[];
};

describe('Admin team', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const api = () => request(app.getHttpServer());
  const admin = { id: '', auth: '' };
  const newEmail = `abubakar-${tag}@example.test`;
  let newUserId = '';

  const inbox = async (email: string) =>
    (
      await api()
        .get('/api/v1/dev/email/messages')
        .query({ email, limit: 5 })
        .expect(200)
    ).body as { kind: string; body: { text: string } }[];
  const linkToken = async (email: string) =>
    (await inbox(email))
      .find((m) => m.kind === 'platform_invite')
      ?.body.text.match(/\/staff\/join\/([A-Za-z0-9_-]+)/)?.[1];
  const login = async (email: string, password: string) => {
    const res = await api()
      .post('/api/v1/auth/login')
      .send({ email, password });
    return {
      status: res.status,
      token: (res.body as { token?: string }).token,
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
    const u = await prisma.user.create({
      data: {
        name: `Team Admin ${tag}`,
        email: `team-admin-${tag}@example.test`,
        emailVerifiedAt: new Date(),
        roles: { create: [{ role: 'ADMIN' }] },
      },
    });
    admin.id = u.id;
    admin.auth = `Bearer ${(await app.get(SessionService).create(u.id, 'password')).token}`;
  });

  afterAll(async () => {
    // Leave no extra administrators behind in the shared dev database.
    await prisma.userRole.deleteMany({
      where: {
        role: { in: ['ADMIN', 'SUPPORT'] },
        user: { email: { endsWith: `${tag}@example.test` } },
      },
    });
    await app.close();
  });

  it('invites a new administrator, who sets a password by email link and gets in', async () => {
    await api()
      .post('/api/v1/admin/team/invites')
      .set('Authorization', admin.auth)
      .send({ name: 'Abubakar', email: 'not-an-email', role: 'ADMIN' })
      .expect(400);
    await api()
      .post('/api/v1/admin/team/invites')
      .set('Authorization', admin.auth)
      .send({ name: 'Abubakar', email: newEmail, role: 'MERCHANT' })
      .expect(400);
    const team = (
      await api()
        .post('/api/v1/admin/team/invites')
        .set('Authorization', admin.auth)
        .send({
          name: 'Abubakar',
          email: newEmail.toUpperCase(),
          role: 'ADMIN',
        })
        .expect(201)
    ).body as Team;
    expect(team.invites.find((i) => i.email === newEmail)?.role).toBe('ADMIN');

    const token = await linkToken(newEmail);
    expect(token).toBeDefined();
    const info = await api()
      .get(`/api/v1/platform-invites/${token}`)
      .expect(200);
    expect(info.body).toMatchObject({
      team: 'WakaTrade',
      role: 'ADMIN',
      hasAccount: false,
    });
    await api()
      .post(`/api/v1/platform-invites/${token}/accept`)
      .send({ password: 'short' })
      .expect(400);
    await api()
      .post(`/api/v1/platform-invites/${token}/accept`)
      .send({ name: 'Abubakar Bello', password: 'a-long-enough-password' })
      .expect(200);
    await api()
      .post(`/api/v1/platform-invites/${token}/accept`)
      .send({ password: 'a-long-enough-password' })
      .expect(410); // used once only

    const l = await login(newEmail, 'a-long-enough-password');
    expect(l.status).toBe(200);
    const list = (
      await api()
        .get('/api/v1/admin/team')
        .set('Authorization', admin.auth)
        .expect(200)
    ).body as Team;
    const m = list.members.find((x) => x.email === newEmail);
    expect(m).toMatchObject({ role: 'ADMIN', you: false });
    newUserId = m!.userId;
    expect(list.invites.find((i) => i.email === newEmail)).toBeUndefined();
    await api()
      .post('/api/v1/admin/team/invites')
      .set('Authorization', admin.auth)
      .send({ name: 'Again', email: newEmail, role: 'SUPPORT' })
      .expect(409);
  });

  it('changes roles and removes people, never leaving WakaTrade without an admin', async () => {
    // Nobody changes their own access.
    await api()
      .post(`/api/v1/admin/team/members/${admin.id}/remove`)
      .set('Authorization', admin.auth)
      .expect(400);

    const token = (await app.get(SessionService).create(newUserId, 'password'))
      .token;
    await api()
      .post(`/api/v1/admin/team/members/${newUserId}/role`)
      .set('Authorization', admin.auth)
      .send({ role: 'SUPPORT' })
      .expect(200);
    // Signed out, and as support they can't manage the team but can answer cases.
    await api()
      .get('/api/v1/admin/team')
      .set('Authorization', `Bearer ${token}`)
      .expect(401);
    expect((await login(newEmail, 'a-long-enough-password')).status).toBe(200);
    const support = (
      await app.get(SessionService).create(newUserId, 'password')
    ).token;
    await api()
      .get('/api/v1/admin/team')
      .set('Authorization', `Bearer ${support}`)
      .expect(403);
    await api()
      .get('/api/v1/admin/support/cases')
      .set('Authorization', `Bearer ${support}`)
      .expect(200);

    await api()
      .post(`/api/v1/admin/team/members/${newUserId}/remove`)
      .set('Authorization', admin.auth)
      .expect(200);
    const roles = await prisma.userRole.findMany({
      where: { userId: newUserId },
    });
    expect(roles).toEqual([]);
    expect(
      await prisma.auditLog.count({
        where: {
          targetId: newUserId,
          action: { in: ['staff.role_changed', 'staff.removed'] },
        },
      }),
    ).toBe(2);
  });

  it('refuses to remove the last administrator', async () => {
    const svc = app.get(AdminTeamService);
    const before = await prisma.userRole.findMany({ where: { role: 'ADMIN' } });
    const solo = await prisma.user.create({
      data: {
        name: 'Solo',
        email: `solo-${tag}@example.test`,
        roles: { create: [{ role: 'ADMIN' }] },
      },
    });
    const actor = await prisma.user.create({
      data: {
        name: 'Actor',
        email: `actor-${tag}@example.test`,
        roles: { create: [{ role: 'SUPPORT' }] },
      },
    });
    await prisma.userRole.deleteMany({
      where: { role: 'ADMIN', userId: { not: solo.id } },
    });
    try {
      await expect(
        svc.setRole(
          { id: actor.id, name: 'Actor', roles: ['ADMIN'] } as never,
          solo.id,
          null,
        ),
      ).rejects.toThrow('at least one administrator');
      expect(
        await prisma.userRole.count({
          where: { userId: solo.id, role: 'ADMIN' },
        }),
      ).toBe(1);
    } finally {
      await prisma.userRole.createMany({
        data: before.map((r) => ({ userId: r.userId, role: 'ADMIN' as const })),
        skipDuplicates: true,
      });
    }
  });
});
