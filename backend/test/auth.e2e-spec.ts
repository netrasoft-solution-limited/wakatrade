/**
 * Sign-in flows against the development database and Redis (WHATSAPP_MODE=simulated).
 * Each run uses fresh random phone numbers, so tests don't collide with earlier runs.
 */
import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { hmacSha256Hex } from '../src/common/crypto';
import { configureApp } from '../src/main';
import { RedisService } from '../src/redis/redis.service';

type Msg = {
  direction: string;
  kind: string;
  channel: string;
  body: { text?: string; buttons?: { id: string }[] };
};

const randomMobile = () =>
  `0803${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`;
const e164 = (local: string) => `+234${local.slice(1)}`;

describe('Auth', () => {
  let app: INestApplication<App>;
  let secret: string;
  const api = () => request(app.getHttpServer());

  const sessionCookie = (res: request.Response) => {
    const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
    return raw?.find((c) => c.startsWith('wt_session='))?.split(';')[0];
  };
  const inbound = (
    from: string,
    body: { text?: string; buttonId?: string; name?: string },
  ) =>
    api()
      .post('/api/v1/dev/whatsapp/inbound')
      .send({ from, ...body })
      .expect(200);
  const messages = async (phone: string) =>
    (
      await api()
        .get('/api/v1/dev/whatsapp/messages')
        .query({ phone })
        .expect(200)
    ).body as Msg[];
  const lastOutbound = async (phone: string) =>
    (await messages(phone)).find((m) => m.direction === 'OUTBOUND');

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication({ rawBody: true });
    configureApp(app);
    await app.init();
    secret = app.get(ConfigService).get<string>('WHATSAPP_APP_SECRET')!;
    // Reset rate-limit counters left by earlier local runs.
    const redis = app.get(RedisService).client;
    const keys = await redis.keys('rl:*');
    if (keys.length) await redis.del(...keys);
  });

  afterAll(async () => {
    await app.close();
  });

  describe('Continue with WhatsApp', () => {
    it('signs in after the customer sends the token and taps Yes', async () => {
      const local = randomMobile();
      const start = await api().post('/api/v1/auth/whatsapp').expect(201);
      const { attemptId, token, whatsappUrl } = start.body as {
        attemptId: string;
        token: string;
        whatsappUrl: string;
      };
      expect(token).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
      expect(whatsappUrl).toBe(
        `https://wa.me/2348000000000?text=${encodeURIComponent(`Sign me in to WakaTrade: ${token}`)}`,
      );

      expect(
        (await api().get(`/api/v1/auth/whatsapp/${attemptId}`).expect(200))
          .body,
      ).toMatchObject({ status: 'pending' });

      await inbound(local, {
        text: `Sign me in to WakaTrade: ${token}`,
        name: 'Bisi Adebayo',
      });
      const waiting = await api()
        .get(`/api/v1/auth/whatsapp/${attemptId}`)
        .expect(200);
      const waitingBody = waiting.body as {
        status: string;
        phoneMasked: string;
      };
      expect(waitingBody.status).toBe('awaiting_confirmation');
      expect(waitingBody.phoneMasked.startsWith('+234 803')).toBe(true);
      expect(sessionCookie(waiting)).toBeUndefined();

      const ask = await lastOutbound(e164(local));
      expect(ask?.kind).toBe('buttons');
      const yes = ask!.body.buttons!.find((b) =>
        b.id.startsWith('login:yes:'),
      )!.id;
      await inbound(local, { buttonId: yes });

      const done = await api()
        .get(`/api/v1/auth/whatsapp/${attemptId}`)
        .expect(200);
      expect(done.body).toMatchObject({
        status: 'confirmed',
        user: { phone: e164(local), name: 'Bisi Adebayo', roles: ['CUSTOMER'] },
      });
      const cookie = sessionCookie(done);
      expect(cookie).toBeDefined();
      expect((done.headers['set-cookie'] as unknown as string[])[0]).toMatch(
        /HttpOnly/,
      );

      // The session can be collected only once.
      const again = await api()
        .get(`/api/v1/auth/whatsapp/${attemptId}`)
        .expect(200);
      expect(again.body).toEqual({ status: 'confirmed' });
      expect(sessionCookie(again)).toBeUndefined();

      const me = await api()
        .get('/api/v1/auth/me')
        .set('Cookie', cookie!)
        .expect(200);
      expect(me.body).toMatchObject({
        phone: e164(local),
        phoneVerified: true,
      });

      await api()
        .post('/api/v1/auth/logout')
        .set('Cookie', cookie!)
        .expect(204);
      await api().get('/api/v1/auth/me').set('Cookie', cookie!).expect(401);
    });

    it('signs the same number into the same account', async () => {
      const local = randomMobile();
      const ids: string[] = [];
      for (let i = 0; i < 2; i++) {
        const { attemptId, token } = (
          await api().post('/api/v1/auth/whatsapp').expect(201)
        ).body as { attemptId: string; token: string };
        await inbound(local, { text: token });
        const yes = (await lastOutbound(e164(local)))!.body.buttons![0].id;
        await inbound(local, { buttonId: yes });
        ids.push(
          (
            (await api().get(`/api/v1/auth/whatsapp/${attemptId}`)).body as {
              user: { id: string };
            }
          ).user.id,
        );
      }
      expect(ids[0]).toBe(ids[1]);
    });

    it('does nothing when the customer taps No', async () => {
      const local = randomMobile();
      const { attemptId, token } = (
        await api().post('/api/v1/auth/whatsapp').expect(201)
      ).body as { attemptId: string; token: string };
      await inbound(local, { text: token });
      const no = (await lastOutbound(e164(local)))!.body.buttons!.find((b) =>
        b.id.startsWith('login:no:'),
      )!.id;
      await inbound(local, { buttonId: no });
      const res = await api()
        .get(`/api/v1/auth/whatsapp/${attemptId}`)
        .expect(200);
      expect(res.body).toMatchObject({ status: 'denied' });
      expect(sessionCookie(res)).toBeUndefined();
    });

    it('uses each token once', async () => {
      const first = randomMobile();
      const second = randomMobile();
      const { attemptId, token } = (
        await api().post('/api/v1/auth/whatsapp').expect(201)
      ).body as { attemptId: string; token: string };
      await inbound(first, { text: token });
      await inbound(second, { text: token });
      expect((await lastOutbound(e164(second)))!.body.text).toContain(
        'expired or was already used',
      );
      const status = (await api().get(`/api/v1/auth/whatsapp/${attemptId}`))
        .body as { phoneMasked: string };
      expect(status.phoneMasked.endsWith(first.slice(-2))).toBe(true);
    });

    it('ignores a Yes tapped from a different number', async () => {
      const owner = randomMobile();
      const attacker = randomMobile();
      const { attemptId, token } = (
        await api().post('/api/v1/auth/whatsapp').expect(201)
      ).body as { attemptId: string; token: string };
      await inbound(owner, { text: token });
      const yes = (await lastOutbound(e164(owner)))!.body.buttons![0].id;
      await inbound(attacker, { buttonId: yes });
      const res = await api()
        .get(`/api/v1/auth/whatsapp/${attemptId}`)
        .expect(200);
      expect(res.body).toMatchObject({ status: 'awaiting_confirmation' });
    });

    it('processes each WhatsApp message id once (webhook retries)', async () => {
      const local = randomMobile();
      const { token } = (await api().post('/api/v1/auth/whatsapp').expect(201))
        .body as { token: string };
      const payload = JSON.stringify({
        object: 'whatsapp_business_account',
        entry: [
          {
            changes: [
              {
                field: 'messages',
                value: {
                  messages: [
                    {
                      id: `wamid.TEST.${token}`,
                      from: e164(local).slice(1),
                      type: 'text',
                      text: { body: token },
                    },
                  ],
                },
              },
            ],
          },
        ],
      });
      const sig = `sha256=${hmacSha256Hex(secret, payload)}`;
      const send = () =>
        api()
          .post('/api/v1/webhooks/whatsapp')
          .set('Content-Type', 'application/json')
          .set('X-Hub-Signature-256', sig)
          .send(payload)
          .expect(200);
      await send();
      await send();
      const out = (await messages(e164(local))).filter(
        (m) => m.direction === 'OUTBOUND',
      );
      expect(out).toHaveLength(1);
    });

    it('rejects unsigned or tampered webhooks', async () => {
      const payload = JSON.stringify({ entry: [] });
      await api()
        .post('/api/v1/webhooks/whatsapp')
        .set('Content-Type', 'application/json')
        .send(payload)
        .expect(401);
      await api()
        .post('/api/v1/webhooks/whatsapp')
        .set('Content-Type', 'application/json')
        .set(
          'X-Hub-Signature-256',
          `sha256=${hmacSha256Hex('wrong-secret', payload)}`,
        )
        .send(payload)
        .expect(401);
    });

    it('answers the Meta subscription handshake only with the right verify token', async () => {
      const token = app
        .get(ConfigService)
        .get<string>('WHATSAPP_VERIFY_TOKEN')!;
      const ok = await api()
        .get('/api/v1/webhooks/whatsapp')
        .query({
          'hub.mode': 'subscribe',
          'hub.verify_token': token,
          'hub.challenge': '12345',
        })
        .expect(200);
      expect(ok.text).toBe('12345');
      await api()
        .get('/api/v1/webhooks/whatsapp')
        .query({
          'hub.mode': 'subscribe',
          'hub.verify_token': 'nope',
          'hub.challenge': '1',
        })
        .expect(403);
    });

    it('reports unknown attempts as expired and rejects malformed ids', async () => {
      expect(
        (
          await api()
            .get('/api/v1/auth/whatsapp/AAAAAAAAAAAAAAAAAAAAAA')
            .expect(200)
        ).body,
      ).toEqual({ status: 'expired' });
      await api().get('/api/v1/auth/whatsapp/bad!id').expect(400);
    });
  });

  describe('SMS fallback', () => {
    it('signs in with the texted code, once', async () => {
      const local = randomMobile();
      await api().post('/api/v1/auth/sms').send({ phone: local }).expect(202);
      const sms = (await messages(e164(local))).find(
        (m) => m.channel === 'SMS',
      )!;
      const code = /(\d{6})/.exec(sms.body.text!)![1];

      const wrong = code === '000000' ? '111111' : '000000';
      await api()
        .post('/api/v1/auth/sms/verify')
        .send({ phone: local, code: wrong })
        .expect(401);
      const ok = await api()
        .post('/api/v1/auth/sms/verify')
        .send({ phone: local, code })
        .expect(200);
      expect(ok.body).toMatchObject({
        user: { phone: e164(local), roles: ['CUSTOMER'] },
      });
      expect(sessionCookie(ok)).toBeDefined();
      await api()
        .post('/api/v1/auth/sms/verify')
        .send({ phone: local, code })
        .expect(401);
    });

    it('limits code requests per number', async () => {
      const local = randomMobile();
      for (let i = 0; i < 3; i++)
        await api().post('/api/v1/auth/sms').send({ phone: local }).expect(202);
      await api().post('/api/v1/auth/sms').send({ phone: local }).expect(429);
    });

    it('rejects non-Nigerian or malformed numbers', async () => {
      await api().post('/api/v1/auth/sms').send({ phone: '12345' }).expect(400);
      await api()
        .post('/api/v1/auth/sms/verify')
        .send({ phone: randomMobile(), code: '12ab56' })
        .expect(400);
    });
  });

  describe('Staff password login', () => {
    it('signs in a merchant and shows their store', async () => {
      const res = await api()
        .post('/api/v1/auth/login')
        .send({
          email: 'Adaeze@GadgetHub.example',
          password: 'wakatrade-dev-2026',
        })
        .expect(200);
      expect(res.body).toMatchObject({
        user: {
          roles: ['MERCHANT'],
          merchants: [{ slug: 'gadgethub-ng', role: 'OWNER' }],
        },
      });
      const cookie = sessionCookie(res)!;
      await api().get('/api/v1/auth/me').set('Cookie', cookie).expect(200);
    });

    it('gives the same error for a wrong password and an unknown email', async () => {
      const a = await api()
        .post('/api/v1/auth/login')
        .send({ email: 'tolu@wakatrade.example', password: 'wrong' })
        .expect(401);
      const b = await api()
        .post('/api/v1/auth/login')
        .send({ email: 'nobody@wakatrade.example', password: 'wrong' })
        .expect(401);
      expect((a.body as { message: string }).message).toBe(
        (b.body as { message: string }).message,
      );
    });

    it('requires a session for /auth/me', async () => {
      await api().get('/api/v1/auth/me').expect(401);
      await api()
        .get('/api/v1/auth/me')
        .set('Authorization', 'Bearer not-a-real-token')
        .expect(401);
    });
  });
});
