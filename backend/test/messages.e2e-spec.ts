/**
 * Customer ↔ store messages through WakaTrade: web and WhatsApp both ways, the
 * Reply button relay, the assistant's message_store tool, privacy and access.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type Anthropic from '@anthropic-ai/sdk';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types';
import { CLAUDE_CLIENT } from '../src/agent/claude-brain';
import { AppModule } from '../src/app.module';
import { SessionService } from '../src/auth/session.service';
import { UsersService } from '../src/auth/users.service';
import { configureApp } from '../src/main';
import { PrismaService } from '../src/prisma/prisma.service';
import { RedisService } from '../src/redis/redis.service';

const naira = (n: number) => n * 100;
const rnd = () => String(Math.floor(Math.random() * 1e7)).padStart(7, '0');
const tag = Math.random().toString(36).slice(2, 7);

type Sent = {
  direction: string;
  kind: string;
  body: { text?: string; buttons?: { id: string; title: string }[] };
};
type Thread = {
  id: string | null;
  messages: {
    sender: string;
    senderName: string;
    body: string;
    channel: string;
  }[];
};

/** A scripted model: one tool call, then a short reply. */
const steps: ((
  p: Anthropic.Beta.MessageCreateParamsNonStreaming,
) => Anthropic.Beta.BetaContentBlock[])[] = [];
const fakeClaude = {
  beta: {
    messages: {
      create: (p: Anthropic.Beta.MessageCreateParamsNonStreaming) => {
        const content = steps.shift()!(p);
        return Promise.resolve({
          id: 'msg',
          type: 'message',
          role: 'assistant',
          model: 'claude-opus-5-5',
          content,
          stop_reason: content.some((b) => b.type === 'tool_use')
            ? 'tool_use'
            : 'end_turn',
          stop_sequence: null,
          usage: { input_tokens: 10, output_tokens: 5 },
        } as unknown as Anthropic.Beta.BetaMessage);
      },
    },
  },
};

describe('Customer ↔ store messages', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const api = () => request(app.getHttpServer());
  const shop = { id: '', slug: '', variant: '', owner: '', ownerPhone: '' };
  let otherStore = '';
  let buyer = { id: '', phone: '', auth: '' };
  let orderRef = '';
  let subRef = '';

  async function customer() {
    const phone = `+234807${rnd()}`;
    const u = await app
      .get(UsersService)
      .customerForVerifiedPhone(phone, 'Ngozi Okafor');
    const { token } = await app.get(SessionService).create(u.id, 'sms_otp');
    return { id: u.id, phone, auth: `Bearer ${token}` };
  }

  async function order(c: { auth: string }, pay = true) {
    await api()
      .post('/api/v1/cart/items')
      .set('Authorization', c.auth)
      .send({ variantId: shop.variant, qty: 1 })
      .expect(200);
    const o = await api()
      .post('/api/v1/checkout/orders')
      .set('Authorization', c.auth)
      .send({
        idempotencyKey: randomUUID(),
        contactName: 'Ngozi Okafor',
        address: { state: 'Lagos', area: 'Lekki', line: '7 Admiralty Way' },
        paymentMethod: 'CARD',
        whatsappUpdates: true,
        expectedTotalKobo: naira(6_000),
      })
      .expect(201);
    const ref = (o.body as { ref: string }).ref;
    if (pay) {
      const init = await api()
        .post(`/api/v1/orders/${ref}/payments`)
        .set('Authorization', c.auth)
        .expect(201);
      await api()
        .post(
          `/api/v1/dev/payments/sandbox/${(init.body as { reference: string }).reference}`,
        )
        .send({ outcome: 'success' })
        .expect(200);
    }
    return ref;
  }

  const wa = async (phone: string) =>
    (
      await api()
        .get('/api/v1/dev/whatsapp/messages')
        .query({ phone, limit: 50 })
        .expect(200)
    ).body as Sent[];
  const inbound = (body: object) =>
    api()
      .post('/api/v1/dev/whatsapp/inbound')
      .send({ from: buyer.phone, ...body })
      .expect(200);
  const thread = async (auth = shop.owner) =>
    (
      await api()
        .get(`/api/v1/merchant/messages/orders/${subRef}`)
        .set('Authorization', auth)
        .expect(200)
    ).body as Thread;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CLAUDE_CLIENT)
      .useValue(fakeClaude)
      .compile();
    app = moduleRef.createNestApplication({ rawBody: true });
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    const redis = app.get(RedisService).client;
    const stale = await redis.keys('rl:*');
    if (stale.length) await redis.del(...stale);

    const staffSession = async (merchantId: string, phone: string | null) => {
      const u = await prisma.user.create({
        data: {
          name: `Chika Owner ${tag}`,
          email: `msg-${rnd()}-${tag}@example.test`,
          phone,
          emailVerifiedAt: new Date(),
          roles: { create: [{ role: 'MERCHANT' }] },
          memberships: { create: [{ merchantId, role: 'OWNER' }] },
        },
      });
      return `Bearer ${(await app.get(SessionService).create(u.id, 'password')).token}`;
    };
    const m = await prisma.merchant.create({
      data: {
        slug: `msg-${tag}`,
        name: `Msg Shop ${tag}`,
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
    const other = await prisma.merchant.create({
      data: {
        slug: `msg-other-${tag}`,
        name: `Other ${tag}`,
        city: 'Lagos',
        state: 'Lagos',
        status: 'APPROVED',
      },
    });
    const audio = await prisma.category.findUniqueOrThrow({
      where: { slug: 'audio' },
    });
    const p = await prisma.product.create({
      data: {
        merchantId: m.id,
        categoryId: audio.id,
        name: `Msg Item ${tag}`,
        status: 'PUBLISHED',
      },
    });
    const v = await prisma.variant.create({
      data: {
        productId: p.id,
        merchantId: m.id,
        sku: `MS-${rnd()}-${tag}`,
        name: 'Default',
        priceKobo: BigInt(naira(5_000)),
        stock: 50,
      },
    });
    const ownerPhone = `+234806${rnd()}`;
    Object.assign(shop, {
      id: m.id,
      slug: m.slug,
      variant: v.id,
      ownerPhone,
      owner: await staffSession(m.id, ownerPhone),
    });
    otherStore = await staffSession(other.id, null);

    buyer = await customer();
    orderRef = await order(buyer);
    subRef = `${orderRef}-A`;
  });

  afterAll(async () => {
    await prisma.product.updateMany({
      where: { merchantId: shop.id },
      data: { status: 'ARCHIVED' },
    });
    await app.close();
  });

  it('customer writes on the web; the store is alerted once and replies to WhatsApp with a Reply button', async () => {
    const empty = await api()
      .get(`/api/v1/orders/${orderRef}/messages`)
      .set('Authorization', buyer.auth)
      .expect(200);
    expect(empty.body).toMatchObject({
      canMessage: true,
      stores: [{ subRef, store: `Msg Shop ${tag}`, messages: [] }],
    });

    await api()
      .post(`/api/v1/orders/${orderRef}/messages`)
      .set('Authorization', buyer.auth)
      .send({ subRef, text: 'Please call when you reach the estate gate.' })
      .expect(201);
    await api()
      .post(`/api/v1/orders/${orderRef}/messages`)
      .set('Authorization', buyer.auth)
      .send({ subRef, text: 'Gate code is 4412.' })
      .expect(201);

    // Inbox: 2 unread, one alert (not one per message), owner told on WhatsApp too.
    const inbox = await api()
      .get('/api/v1/merchant/messages')
      .set('Authorization', shop.owner)
      .expect(200);
    expect(inbox.body).toMatchObject({
      unread: 2,
      conversations: [{ orderRef: subRef, customer: 'Ngozi', unread: 2 }],
    });
    const alerts = await prisma.notification.count({
      where: { merchantId: shop.id, kind: 'message_new' },
    });
    expect(alerts).toBe(1);
    expect(
      (await wa(shop.ownerPhone)).some((m) =>
        m.body.text?.includes('New message from Ngozi'),
      ),
    ).toBe(true);

    // Opening the thread marks it read; the customer's phone isn't in it.
    const t = await thread();
    expect(t.messages.map((m) => [m.sender, m.body])).toEqual([
      ['CUSTOMER', 'Please call when you reach the estate gate.'],
      ['CUSTOMER', 'Gate code is 4412.'],
    ]);
    expect(JSON.stringify(t)).not.toContain(buyer.phone);
    expect(
      (
        await api()
          .get('/api/v1/merchant/messages/unread-count')
          .set('Authorization', shop.owner)
          .expect(200)
      ).body,
    ).toEqual({ unread: 0 });

    // The store replies; the customer gets it on WhatsApp with a Reply button.
    const replied = await api()
      .post(`/api/v1/merchant/messages/orders/${subRef}`)
      .set('Authorization', shop.owner)
      .send({ text: 'Noted! Rider arrives by 3pm.' })
      .expect(201);
    expect((replied.body as Thread).messages.at(-1)).toMatchObject({
      sender: 'STORE',
      senderName: 'Chika',
    });
    const toCustomer = (await wa(buyer.phone)).find((m) =>
      m.body.text?.includes('Rider arrives by 3pm'),
    )!;
    expect(toCustomer.kind).toBe('buttons');
    expect(toCustomer.body.text).toContain(
      `*Msg Shop ${tag}* about your order ${subRef}`,
    );
    expect(JSON.stringify(toCustomer)).not.toContain(shop.ownerPhone);
  });

  it('tapping Reply on WhatsApp sends the next message to the store, or cancels', async () => {
    const button = (await wa(buyer.phone)).find(
      (m) => m.kind === 'buttons' && m.body.text?.includes('Rider arrives'),
    )!.body.buttons![0];
    await inbound({ buttonId: button.id });
    expect((await wa(buyer.phone))[0].body.text).toContain(
      `Type your message to *Msg Shop ${tag}*`,
    );
    await inbound({ text: 'Thank you, I will be home.' });
    expect((await wa(buyer.phone))[0].body.text).toContain(
      `Sent to Msg Shop ${tag} ✅`,
    );
    expect((await thread()).messages.at(-1)).toMatchObject({
      sender: 'CUSTOMER',
      body: 'Thank you, I will be home.',
      channel: 'WHATSAPP',
    });

    await inbound({ buttonId: button.id });
    await inbound({ text: 'cancel' });
    expect((await wa(buyer.phone))[0].body.text).toBe(
      `Okay, nothing was sent to Msg Shop ${tag}.`,
    );
    expect((await thread()).messages.at(-1)?.body).toBe(
      'Thank you, I will be home.',
    );

    // Someone else's number can't use the button.
    const stranger = await customer();
    await api()
      .post('/api/v1/dev/whatsapp/inbound')
      .send({ from: stranger.phone, buttonId: button.id })
      .expect(200);
    expect((await wa(stranger.phone))[0].body.text).toContain(
      'isn’t available',
    );
  });

  it('the assistant passes a message on with message_store', async () => {
    steps.push(
      () => [
        {
          type: 'tool_use',
          id: 'toolu_msg',
          name: 'message_store',
          input: { order_ref: orderRef, message: 'Can you add a gift note?' },
        } as unknown as Anthropic.Beta.BetaContentBlock,
      ],
      () => [
        {
          type: 'text',
          text: 'Done — I’ve sent that to the store.',
          citations: null,
        },
      ],
    );
    await inbound({ text: 'tell the seller to add a gift note please' });
    expect((await wa(buyer.phone))[0].body.text).toBe(
      'Done — I’ve sent that to the store.',
    );
    expect((await thread()).messages.at(-1)).toMatchObject({
      sender: 'CUSTOMER',
      body: 'Can you add a gift note?',
      channel: 'WHATSAPP',
    });
  });

  it('keeps conversations to the order’s own customer and store, and paid orders only', async () => {
    await api()
      .get(`/api/v1/merchant/messages/orders/${subRef}`)
      .set('Authorization', otherStore)
      .expect(404);
    await api()
      .post(`/api/v1/merchant/messages/orders/${subRef}`)
      .set('Authorization', otherStore)
      .send({ text: 'hi' })
      .expect(404);
    const stranger = await customer();
    await api()
      .get(`/api/v1/orders/${orderRef}/messages`)
      .set('Authorization', stranger.auth)
      .expect(404);
    await api()
      .post(`/api/v1/orders/${orderRef}/messages`)
      .set('Authorization', stranger.auth)
      .send({ subRef, text: 'hi' })
      .expect(404);
    // A subRef from another order can't be smuggled in.
    await api()
      .post(`/api/v1/orders/${orderRef}/messages`)
      .set('Authorization', buyer.auth)
      .send({ subRef: 'WT-261212-ZZZZ-A', text: 'hi' })
      .expect(400);

    const unpaid = await order(stranger, false);
    const blocked = await api()
      .post(`/api/v1/orders/${unpaid}/messages`)
      .set('Authorization', stranger.auth)
      .send({ subRef: `${unpaid}-A`, text: 'hello?' })
      .expect(403);
    expect((blocked.body as { message: string }).message).toContain(
      'once your order is paid',
    );
    await api()
      .post(`/api/v1/orders/${orderRef}/messages`)
      .set('Authorization', buyer.auth)
      .send({ subRef, text: '   ' })
      .expect(400);
  });
});
