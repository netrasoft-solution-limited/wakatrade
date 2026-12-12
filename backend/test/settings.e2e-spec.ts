/** Seller Centre settings: profile, delivery and pickup, team invitations, payout account. */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { SessionService } from '../src/auth/session.service';
import { configureApp } from '../src/main';
import { PrismaService } from '../src/prisma/prisma.service';
import { RedisService } from '../src/redis/redis.service';

const naira = (n: number) => n * 100;
const tag = Math.random().toString(36).slice(2, 7);

type Settings = {
  you: { role: string };
  profile: { name: string; contactPhone: string | null; description: string };
  delivery: {
    pickupAddress: string | null;
    rates: { state: string; feeKobo: number; etaText: string }[];
  };
  team: {
    members: { userId: string; email: string; role: string; you: boolean }[];
    invites: { id: string; email: string }[];
  };
  payout: {
    bankName: string;
    accountNumber: string;
    accountName: string;
  } | null;
};
type Mail = { kind: string; body: { subject: string; text: string } };

describe('Store settings', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let shopId = '';
  let owner = '';
  let staff = '';
  let staffUserId = '';
  const ownerEmail = `owner-${tag}@example.test`;
  const api = () => request(app.getHttpServer());

  const inbox = async (email: string) =>
    (
      await api()
        .get('/api/v1/dev/email/messages')
        .query({ email, limit: 20 })
        .expect(200)
    ).body as Mail[];
  const tokenIn = (mails: Mail[]) =>
    mails
      .find((m) => m.kind === 'staff_invite')
      ?.body.text.match(/\/staff\/invite\/([A-Za-z0-9_-]+)/)?.[1];

  async function member(role: 'OWNER' | 'STAFF', email: string) {
    const u = await prisma.user.create({
      data: {
        name: `${role} ${tag}`,
        email,
        emailVerifiedAt: new Date(),
        phone:
          role === 'OWNER'
            ? `+234802${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`
            : null,
        roles: { create: [{ role: 'MERCHANT' }] },
        memberships: { create: [{ merchantId: shopId, role }] },
      },
    });
    const { token } = await app.get(SessionService).create(u.id, 'password');
    return { id: u.id, auth: `Bearer ${token}` };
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

    const shop = await prisma.merchant.create({
      data: {
        slug: `settings-${tag}`,
        name: `Settings Shop ${tag}`,
        city: 'Ibadan',
        state: 'Oyo',
        status: 'APPROVED',
        verifiedAt: new Date(),
        deliveryRates: {
          create: [
            { state: 'Oyo', feeKobo: BigInt(naira(1000)), etaText: '1 day' },
          ],
        },
      },
    });
    shopId = shop.id;
    owner = (await member('OWNER', ownerEmail)).auth;
    const s = await member('STAFF', `staff-${tag}@example.test`);
    staff = s.auth;
    staffUserId = s.id;
  });

  afterAll(() => app.close());

  const get = async (auth: string) =>
    (
      await api()
        .get('/api/v1/merchant/settings')
        .set('Authorization', auth)
        .expect(200)
    ).body as Settings;

  it('lets the team read settings, and only owners change them', async () => {
    const s = await get(staff);
    expect(s.you.role).toBe('STAFF');
    expect(s.delivery.rates).toEqual([
      { state: 'Oyo', feeKobo: naira(1000), etaText: '1 day' },
    ]);
    const denied = await api()
      .put('/api/v1/merchant/settings/profile')
      .set('Authorization', staff)
      .send({
        name: 'Hijack',
        sells: 'Anything',
        city: 'Ibadan',
        state: 'Oyo',
        businessAddress: '1 Road Street',
      })
      .expect(403);
    expect(denied.body).toMatchObject({ code: 'OWNER_ONLY' });

    await api()
      .put('/api/v1/merchant/settings/profile')
      .set('Authorization', owner)
      .send({
        name: 'X',
        sells: 'Drinks',
        city: 'Ibadan',
        state: 'Oyo',
        businessAddress: '1 Road Street',
        contactPhone: '12345',
      })
      .expect(400);
    const updated = await api()
      .put('/api/v1/merchant/settings/profile')
      .set('Authorization', owner)
      .send({
        name: `Settings Shop Renamed ${tag}`,
        description: 'Cold drinks and snacks in Bodija.',
        sells: 'Drinks and snacks',
        city: 'Ibadan',
        state: 'Oyo',
        businessAddress: '4 Bodija Market Road',
        contactPhone: '0803 555 0199',
        contactEmail: '',
      })
      .expect(200);
    expect((updated.body as Settings).profile).toMatchObject({
      name: `Settings Shop Renamed ${tag}`,
      contactPhone: '+2348035550199',
      description: 'Cold drinks and snacks in Bodija.',
    });
  });

  it('replaces delivery fees and pickup, with checks', async () => {
    const put = (body: object) =>
      api()
        .put('/api/v1/merchant/settings/delivery')
        .set('Authorization', owner)
        .send(body);
    await put({
      rates: [
        { state: 'Oyo', feeKobo: 100, etaText: '1 day' },
        { state: 'Oyo', feeKobo: 200, etaText: '2 days' },
      ],
    }).expect(400);
    await put({
      rates: [{ state: 'Atlantis', feeKobo: 100, etaText: '1 day' }],
    }).expect(400);
    await put({
      rates: [{ state: 'Lagos', feeKobo: naira(60_000), etaText: '1 day' }],
    }).expect(400); // above ₦50,000
    await put({ rates: [], pickupAddress: null }).expect(400); // customers couldn't order at all
    const ok = await put({
      rates: [
        { state: 'Oyo', feeKobo: naira(800), etaText: 'Same day' },
        { state: 'Lagos', feeKobo: naira(2500), etaText: '2–3 days' },
      ],
      pickupAddress: '4 Bodija Market Road, Ibadan',
    }).expect(200);
    expect((ok.body as Settings).delivery).toEqual({
      pickupAddress: '4 Bodija Market Road, Ibadan',
      rates: [
        { state: 'Lagos', feeKobo: naira(2500), etaText: '2–3 days' },
        { state: 'Oyo', feeKobo: naira(800), etaText: 'Same day' },
      ],
    });
    // The public store page (and so checkout) uses the new fees.
    const pub = await api().get(`/api/v1/stores/settings-${tag}`).expect(200);
    expect(pub.body).toMatchObject({
      pickupAddress: '4 Bodija Market Road, Ibadan',
    });
    expect(
      (pub.body as { deliveryRates: unknown[] }).deliveryRates,
    ).toHaveLength(2);
  });

  it('invites a team member by email; the link sets their password once', async () => {
    const email = `newstaff-${tag}@example.test`;
    await api()
      .post('/api/v1/merchant/settings/team/invites')
      .set('Authorization', staff)
      .send({ name: 'Kunle', email })
      .expect(403);
    await api()
      .post('/api/v1/merchant/settings/team/invites')
      .set('Authorization', owner)
      .send({ name: 'Kunle Ade', email })
      .expect(201);
    const token = tokenIn(await inbox(email))!;
    expect(token).toBeDefined();

    const info = await api().get(`/api/v1/staff-invites/${token}`).expect(200);
    expect(info.body).toMatchObject({
      name: 'Kunle Ade',
      email,
      hasAccount: false,
      role: 'STAFF',
    });
    await api()
      .post(`/api/v1/staff-invites/${token}/accept`)
      .send({ password: 'short' })
      .expect(400);
    await api()
      .post(`/api/v1/staff-invites/${token}/accept`)
      .send({ password: 'kunle-password-1' })
      .expect(200);
    await api()
      .post(`/api/v1/staff-invites/${token}/accept`)
      .send({ password: 'kunle-password-1' })
      .expect(410);
    await api()
      .get('/api/v1/staff-invites/not-a-real-token-at-all-xyz')
      .expect(404);

    // They can sign in to Seller Centre with that password; the owner was told.
    const login = await api()
      .post('/api/v1/auth/login')
      .send({ email, password: 'kunle-password-1' })
      .expect(200);
    expect(
      (login.body as { user: { merchants: { slug: string; role: string }[] } })
        .user.merchants,
    ).toEqual([
      expect.objectContaining({ slug: `settings-${tag}`, role: 'STAFF' }),
    ]);
    expect((await inbox(ownerEmail)).map((m) => m.kind)).toContain(
      'team_joined',
    );
    const s = await get(owner);
    expect(s.team.members.map((m) => m.email)).toContain(email);
    expect(s.team.invites).toEqual([]);
  });

  it('withdraws invitations and removes members, ending their access', async () => {
    const email = `maybe-${tag}@example.test`;
    const after = await api()
      .post('/api/v1/merchant/settings/team/invites')
      .set('Authorization', owner)
      .send({ name: 'Maybe Later', email })
      .expect(201);
    const inv = (after.body as Settings).team.invites.find(
      (i) => i.email === email,
    )!;
    const token = tokenIn(await inbox(email))!;
    await api()
      .delete(`/api/v1/merchant/settings/team/invites/${inv.id}`)
      .set('Authorization', owner)
      .expect(200);
    await api().get(`/api/v1/staff-invites/${token}`).expect(410);

    // Owners can't remove themselves; staff are removed and signed out.
    const me = (await get(owner)).team.members.find((m) => m.you)!;
    await api()
      .delete(`/api/v1/merchant/settings/team/members/${me.userId}`)
      .set('Authorization', owner)
      .expect(400);
    await api()
      .delete(`/api/v1/merchant/settings/team/members/${staffUserId}`)
      .set('Authorization', owner)
      .expect(200);
    await api()
      .get('/api/v1/merchant/settings')
      .set('Authorization', staff)
      .expect(401);
    const roles = await prisma.userRole.findMany({
      where: { userId: staffUserId },
    });
    expect(roles.map((r) => r.role)).not.toContain('MERCHANT');
  });

  it('saves a payout account only after the bank confirms the name, and alerts the owner', async () => {
    const banks = (
      await api()
        .get('/api/v1/merchant/settings/payout/banks')
        .set('Authorization', owner)
        .expect(200)
    ).body as { code: string; name: string }[];
    const gtb = banks.find((b) => b.name === 'Guaranty Trust Bank')!;
    const missing = await api()
      .post('/api/v1/merchant/settings/payout/resolve')
      .set('Authorization', owner)
      .send({ bankCode: gtb.code, accountNumber: '0000000000' })
      .expect(400);
    expect(missing.body).toMatchObject({ code: 'ACCOUNT_NOT_FOUND' });
    await api()
      .post('/api/v1/merchant/settings/payout/resolve')
      .set('Authorization', owner)
      .send({ bankCode: gtb.code, accountNumber: '01234' })
      .expect(400);
    const looked = await api()
      .post('/api/v1/merchant/settings/payout/resolve')
      .set('Authorization', owner)
      .send({ bankCode: gtb.code, accountNumber: '0123456789' })
      .expect(200);
    expect(looked.body).toMatchObject({
      accountName: 'SANDBOX ACCOUNT 6789',
      bankName: 'Guaranty Trust Bank',
    });

    const saved = await api()
      .put('/api/v1/merchant/settings/payout')
      .set('Authorization', owner)
      .send({ bankCode: gtb.code, accountNumber: '0123456789' })
      .expect(200);
    expect((saved.body as Settings).payout).toMatchObject({
      bankName: 'Guaranty Trust Bank',
      accountNumber: '••••••6789',
      accountName: 'SANDBOX ACCOUNT 6789',
    });
    expect(JSON.stringify(saved.body)).not.toContain('0123456789'); // never sent back in full
    expect((await inbox(ownerEmail)).map((m) => m.kind)).toContain(
      'payout_changed',
    );

    const finance = await api()
      .get('/api/v1/merchant/finance')
      .set('Authorization', owner)
      .expect(200);
    expect(finance.body).toMatchObject({
      payoutAccount: {
        bankName: 'Guaranty Trust Bank',
        accountNumber: '••••••6789',
      },
    });

    const audit = await prisma.auditLog.findMany({
      where: { targetType: 'Merchant', targetId: shopId },
    });
    expect(audit.map((a) => a.action)).toEqual(
      expect.arrayContaining([
        'store.profile_updated',
        'store.delivery_updated',
        'team.invited',
        'team.invite_accepted',
        'team.invite_revoked',
        'team.member_removed',
        'store.payout_account_changed',
      ]),
    );
  });
});
