/**
 * Seller support (Seller Centre → Help): stores open cases with WakaTrade,
 * support staff reply and resolve from the admin portal, and each side is told.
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
import { PrismaService } from '../src/prisma/prisma.service';
import { RedisService } from '../src/redis/redis.service';
import { staffAuth } from './agent-fixtures';

const naira = (n: number) => n * 100;
const rnd = () => String(Math.floor(Math.random() * 1e7)).padStart(7, '0');
const tag = Math.random().toString(36).slice(2, 7);

type Case = {
  ref: string;
  status: 'OPEN' | 'ANSWERED' | 'RESOLVED';
  subject: string;
  order: { ref: string } | null;
  resolutionNote: string | null;
  messages: { fromStaff: boolean; author: string; body: string }[];
};

describe('Seller support cases', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const api = () => request(app.getHttpServer());
  const a = { id: '', owner: '', staff: '', staffEmail: '', orderRef: '' };
  const b = { id: '', owner: '' };
  let admin = '';
  let support = '';
  let customer = '';
  let caseRef = '';

  async function store(key: string) {
    const m = await prisma.merchant.create({
      data: {
        slug: `support-${key}-${tag}`,
        name: `Support ${key} ${tag}`,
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
    const member = async (role: 'OWNER' | 'STAFF') => {
      const email = `support-${key}-${role.toLowerCase()}-${tag}@example.test`;
      const u = await prisma.user.create({
        data: {
          name: `Tola ${role} ${key}`,
          email,
          emailVerifiedAt: new Date(),
          roles: { create: [{ role: 'MERCHANT' }] },
          memberships: { create: [{ merchantId: m.id, role }] },
        },
      });
      return {
        email,
        auth: `Bearer ${(await app.get(SessionService).create(u.id, 'password')).token}`,
      };
    };
    return { m, member };
  }

  const open = (auth: string, body: object) =>
    api()
      .post('/api/v1/merchant/support/cases')
      .set('Authorization', auth)
      .send(body);
  const staffCase = async (ref: string, auth = admin) =>
    (
      await api()
        .get(`/api/v1/admin/support/cases/${ref}`)
        .set('Authorization', auth)
        .expect(200)
    ).body as Case;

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

    const sa = await store('a');
    const staff = await sa.member('STAFF');
    Object.assign(a, {
      id: sa.m.id,
      owner: (await sa.member('OWNER')).auth,
      staff: staff.auth,
      staffEmail: staff.email,
    });
    const sb = await store('b');
    Object.assign(b, { id: sb.m.id, owner: (await sb.member('OWNER')).auth });
    admin = await staffAuth(app, 'ADMIN');
    support = await staffAuth(app, 'SUPPORT');

    // One paid order at store A.
    const audio = await prisma.category.findUniqueOrThrow({
      where: { slug: 'audio' },
    });
    const p = await prisma.product.create({
      data: {
        merchantId: a.id,
        categoryId: audio.id,
        name: `Support Speaker ${tag}`,
        status: 'PUBLISHED',
      },
    });
    const v = await prisma.variant.create({
      data: {
        productId: p.id,
        merchantId: a.id,
        sku: `SP-${rnd()}-${tag}`,
        name: 'Default',
        priceKobo: BigInt(naira(5_000)),
        stock: 10,
      },
    });
    const u = await app
      .get(UsersService)
      .customerForVerifiedPhone(`+234803${rnd()}`, 'Support Buyer');
    customer = `Bearer ${(await app.get(SessionService).create(u.id, 'sms_otp')).token}`;
    await api()
      .post('/api/v1/cart/items')
      .set('Authorization', customer)
      .send({ variantId: v.id, qty: 1 })
      .expect(200);
    const o = await api()
      .post('/api/v1/checkout/orders')
      .set('Authorization', customer)
      .send({
        idempotencyKey: randomUUID(),
        contactName: 'Support Buyer',
        address: { state: 'Lagos', area: 'Yaba', line: '1 Road' },
        paymentMethod: 'CARD',
        whatsappUpdates: false,
        expectedTotalKobo: naira(6_000),
      })
      .expect(201);
    a.orderRef = (o.body as { ref: string }).ref;
  });

  afterAll(async () => {
    // Close this run's cases so the shared database's open inbox doesn't grow run after run.
    await prisma.supportCase.updateMany({
      where: { merchantId: { in: [a.id, b.id] }, status: { not: 'RESOLVED' } },
      data: {
        status: 'RESOLVED',
        resolvedAt: new Date(),
        resolutionNote: 'Closed after tests',
      },
    });
    await prisma.product.updateMany({
      where: { merchantId: a.id },
      data: { status: 'ARCHIVED' },
    });
    await app.close();
  });

  it('gives the help guides the live platform settings', async () => {
    const f = await api()
      .get('/api/v1/merchant/support/facts')
      .set('Authorization', a.staff)
      .expect(200);
    const facts = f.body as {
      acceptWindowHours: unknown;
      acceptReminderMinutes: unknown;
      holdMinutes: unknown;
    };
    expect(typeof facts.acceptWindowHours).toBe('number');
    expect(typeof facts.acceptReminderMinutes).toBe('number');
    expect(facts.holdMinutes).toEqual({ CARD: 30, TRANSFER: 60, USSD: 30 });
  });

  it('lets any team member open a case, checked and linked to their own order', async () => {
    const good = {
      topic: 'ORDERS',
      subject: 'Customer says the parcel never arrived',
      body: 'GIG says it was delivered yesterday but the customer says no. What should I do?',
      orderRef: a.orderRef.toLowerCase(),
    };
    await open(customer, good).expect(403);
    await open(a.staff, { ...good, subject: 'Hi' }).expect(400);
    await open(a.staff, { ...good, topic: 'COMPLAINT' }).expect(400);
    await open(a.staff, { ...good, orderRef: 'not-a-ref' }).expect(400);
    const other = await open(b.owner, good).expect(400);
    expect((other.body as { code: string }).code).toBe('ORDER_NOT_FOUND');

    const res = await open(a.staff, good).expect(201);
    const c = res.body as Case;
    expect(c.ref).toMatch(/^SC-\d{6}-[A-Z0-9]{6}$/);
    expect(c).toMatchObject({
      status: 'OPEN',
      order: { ref: `${a.orderRef}-A` },
      messages: [{ fromStaff: false, body: good.body }],
    });
    caseRef = c.ref;

    const mine = (
      await api()
        .get('/api/v1/merchant/support/cases?status=open')
        .set('Authorization', a.owner)
        .expect(200)
    ).body as { ref: string }[];
    expect(mine.map((x) => x.ref)).toContain(caseRef);

    // Another store can't see it.
    await api()
      .get(`/api/v1/merchant/support/cases/${caseRef}`)
      .set('Authorization', b.owner)
      .expect(404);
    const theirs = (
      await api()
        .get('/api/v1/merchant/support/cases')
        .set('Authorization', b.owner)
        .expect(200)
    ).body as unknown[];
    expect(theirs).toEqual([]);
  });

  it('lets WakaTrade support answer; the store is notified in-app and by email', async () => {
    await api()
      .get('/api/v1/admin/support/cases')
      .set('Authorization', a.owner)
      .expect(403);
    const list = (
      await api()
        .get('/api/v1/admin/support/cases')
        .set('Authorization', support)
        .expect(200)
    ).body as { counts: { open: number }; items: { ref: string }[] };
    expect(list.items.map((x) => x.ref)).toContain(caseRef);
    expect(list.counts.open).toBeGreaterThan(0);

    const reply =
      'We’ve asked GIG for the proof of delivery. We’ll update you here.';
    const replied = (
      await api()
        .post(`/api/v1/admin/support/cases/${caseRef}/reply`)
        .set('Authorization', support)
        .send({ text: reply })
        .expect(200)
    ).body as Case;
    expect(replied.status).toBe('ANSWERED');

    const forStore = (
      await api()
        .get(`/api/v1/merchant/support/cases/${caseRef}`)
        .set('Authorization', a.owner)
        .expect(200)
    ).body as Case;
    expect(forStore.messages[1]).toMatchObject({
      fromStaff: true,
      body: reply,
    });
    expect(forStore.messages[1].author).toMatch(/· WakaTrade support$/);

    const notes = await prisma.notification.findMany({
      where: { merchantId: a.id, kind: 'support_reply' },
    });
    expect(notes).toHaveLength(2); // owner and staff
    expect(notes[0].link).toBe(`/merchant/help/cases/${caseRef}`);

    const mail = (
      await api()
        .get('/api/v1/dev/email/messages')
        .query({ email: a.staffEmail, limit: 5 })
        .expect(200)
    ).body as { kind: string; body: { subject: string; text: string } }[];
    const m = mail.find((x) => x.kind === 'support_reply');
    expect(m?.body.subject).toContain(caseRef);
    expect(m?.body.text).toContain(reply);

    expect(
      await prisma.auditLog.count({
        where: { action: 'support.replied', targetType: 'SupportCase' },
      }),
    ).toBeGreaterThan(0);
  });

  it('moves between waiting-on-us, solved and reopened', async () => {
    const say = (text: string) =>
      api()
        .post(`/api/v1/merchant/support/cases/${caseRef}/messages`)
        .set('Authorization', a.owner)
        .send({ text })
        .expect(200);
    expect(((await say('Thanks, waiting.')).body as Case).status).toBe('OPEN');

    const solved = (
      await api()
        .post(`/api/v1/merchant/support/cases/${caseRef}/resolve`)
        .set('Authorization', a.staff)
        .expect(200)
    ).body as Case;
    expect(solved.status).toBe('RESOLVED');
    expect(solved.resolutionNote).toContain('at the store');

    // Writing again reopens it.
    expect(((await say('Actually, one more thing.')).body as Case).status).toBe(
      'OPEN',
    );

    const note =
      'GIG confirmed delivery with a signed slip; customer informed.';
    const closed = (
      await api()
        .post(`/api/v1/admin/support/cases/${caseRef}/resolve`)
        .set('Authorization', admin)
        .send({ note })
        .expect(200)
    ).body as Case;
    expect(closed).toMatchObject({ status: 'RESOLVED', resolutionNote: note });
    await api()
      .post(`/api/v1/admin/support/cases/${caseRef}/resolve`)
      .set('Authorization', admin)
      .send({ note })
      .expect(400);
    expect(
      await prisma.notification.count({
        where: { merchantId: a.id, kind: 'support_resolved' },
      }),
    ).toBe(2);
    expect((await staffCase(caseRef)).messages).toHaveLength(4);
  });

  it('caps how many cases a store keeps open', async () => {
    for (let i = 0; i < 10; i++)
      await open(b.owner, {
        topic: 'OTHER',
        subject: `Question number ${i + 1}`,
        body: 'A question about how WakaTrade works.',
      }).expect(201);
    const res = await open(b.owner, {
      topic: 'OTHER',
      subject: 'One too many',
      body: 'A question about how WakaTrade works.',
    }).expect(429);
    expect((res.body as { code: string }).code).toBe('TOO_MANY_OPEN_CASES');
  });
});
