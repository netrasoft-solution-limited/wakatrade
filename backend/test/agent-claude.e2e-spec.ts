/**
 * WhatsApp assistant with Claude (PRD §7.4), against a scripted stand-in for the
 * Claude API: the tool loop, facts coming only from tools, the deterministic
 * "Confirm & pay" gate, payment confirmation only from Paystack, and the menu
 * fallback when the API fails.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type Anthropic from '@anthropic-ai/sdk';
import request from 'supertest';
import type { App } from 'supertest/types';
import {
  CLAUDE_CLIENT,
  SYSTEM_PROMPT,
  type ClaudeClient,
} from '../src/agent/claude-brain';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/main';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  chat,
  createFixture,
  naira,
  removeFixture,
  type Fixture,
} from './agent-fixtures';

type Params = Anthropic.Beta.MessageCreateParamsNonStreaming;
type Step = (p: Params) => Anthropic.Beta.BetaContentBlock[] | Error;

/** Scripted model: each call takes the next step and records what it was sent. */
class FakeClaude implements ClaudeClient {
  steps: Step[] = [];
  calls: Params[] = [];
  private n = 0;
  beta = {
    messages: {
      create: (params: Params): Promise<Anthropic.Beta.BetaMessage> => {
        // Snapshot: the caller keeps appending to the same arrays.
        this.calls.push(JSON.parse(JSON.stringify(params)) as Params);
        const step = this.steps.shift();
        if (!step) throw new Error('No scripted step left');
        const content = step(params);
        if (content instanceof Error) return Promise.reject(content);
        return Promise.resolve({
          id: `msg_${++this.n}`,
          type: 'message',
          role: 'assistant',
          model: 'claude-opus-5-5',
          content,
          stop_reason: content.some((b) => b.type === 'tool_use')
            ? 'tool_use'
            : 'end_turn',
          stop_sequence: null,
          usage: { input_tokens: 1200, output_tokens: 80 },
        } as unknown as Anthropic.Beta.BetaMessage);
      },
    },
  };
}

let toolN = 0;
const use = (name: string, input: Record<string, unknown>) =>
  ({
    type: 'tool_use',
    id: `toolu_${++toolN}`,
    name,
    input,
  }) as unknown as Anthropic.Beta.BetaContentBlock;
const say = (text: string) =>
  ({ type: 'text', text, citations: null }) as Anthropic.Beta.BetaContentBlock;

/** The tool results the model was sent on its latest call, parsed. */
function results(p: Params): { content: unknown; is_error?: boolean }[] {
  const last = p.messages[p.messages.length - 1];
  return (last.content as Anthropic.Beta.BetaToolResultBlockParam[]).map(
    (r) => ({
      is_error: r.is_error,
      content:
        typeof r.content === 'string' && r.content.startsWith('{')
          ? (JSON.parse(r.content) as unknown)
          : r.content,
    }),
  );
}

describe('WhatsApp assistant — Claude with shopping tools', () => {
  let app: INestApplication<App>;
  let f: Fixture;
  let prisma: PrismaService;
  const claude = new FakeClaude();
  const api = () => request(app.getHttpServer());

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CLAUDE_CLIENT)
      .useValue(claude)
      .compile();
    app = moduleRef.createNestApplication({ rawBody: true });
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    f = await createFixture(app);
  });

  afterEach(() => {
    expect(claude.steps).toEqual([]); // every scripted step was used
    claude.calls = [];
  });

  afterAll(async () => {
    await removeFixture(app, f);
    await app.close();
  });

  it('searches with the customer’s budget and state, and answers from the results', async () => {
    const c = chat(app, 'Kemi Adebayo');
    let found:
      | { results: { product_id: string; name: string; from_price: string }[] }
      | undefined;
    claude.steps = [
      () => [
        use('search_products', {
          query: `earbuds ${f.tag}`,
          max_price_naira: 20_000,
          delivers_to_state: 'oyo state',
          in_stock_only: true,
        }),
      ],
      (p) => {
        found = results(p)[0].content as typeof found;
        return [say(`1. Agent Earbuds — ${found!.results[0].from_price}`)];
      },
    ];
    const [reply] = await c.say(
      `I need earbuds under 20k, delivered to Ibadan ${f.tag}`,
    );
    expect(reply.body.text).toBe('1. Agent Earbuds — ₦15,000');
    // Budget, stock and delivery filters applied by the server, not the model.
    expect(found!.results.map((r) => r.name)).toEqual([
      `Agent Earbuds ${f.tag}`,
    ]);

    const first = claude.calls[0];
    expect(first.model).toBe('claude-opus-5-5');
    expect(first.system).toBe(SYSTEM_PROMPT);
    expect(first).toMatchObject({
      output_config: { effort: 'low' },
      cache_control: { type: 'ephemeral' },
      fallbacks: 'default',
      betas: ['server-side-fallback-2026-07-01'],
    });
    // Customer message, then a server note with who they are; never in the cached system prompt.
    expect(first.messages[0]).toMatchObject({ role: 'user' });
    expect(first.messages[1]).toMatchObject({ role: 'system' });
    expect(JSON.stringify(first.messages[1].content)).toContain('Kemi Adebayo');

    // The history is stored exactly as exchanged, ready for the next turn.
    const conv = await prisma.agentConversation.findFirstOrThrow({
      where: { phone: c.phone },
    });
    const roles = (conv.messages as { role: string }[]).map((m) => m.role);
    expect(roles).toEqual(['user', 'system', 'assistant', 'user', 'assistant']);
    expect(conv).toMatchObject({
      turns: 1,
      inputTokens: 2400,
      outputTokens: 160,
    });
  });

  it('refuses made-up ids, adds real variants, and only the customer’s tap places the order', async () => {
    const c = chat(app, 'Tunde Bakare');
    let toolErrors: { content: unknown; is_error?: boolean }[] = [];
    claude.steps = [
      () => [use('add_to_cart', { variant_id: 'black-earbuds', qty: 1 })],
      (p) => {
        toolErrors = results(p);
        return [use('get_product', { product_id: f.buds.productId })];
      },
      () => [use('add_to_cart', { variant_id: f.buds.black, qty: 2 })],
      () => [say('Added 2 black earbuds to your cart.')],
    ];
    await c.say('add 2 of the black Agent Earbuds');
    expect(toolErrors[0]).toMatchObject({ is_error: true });
    expect(String(toolErrors[0].content)).toContain('must be an id');

    // Checkout: the model asks for a summary; the server writes it and the buttons.
    let prepared: Record<string, unknown> = {};
    claude.steps = [
      () => [
        use('prepare_checkout', {
          state: 'Oyo',
          area: 'Bodija, Ibadan',
          address_line: '5 Ring Road',
          payment_method: 'TRANSFER',
        }),
      ],
      (p) => {
        prepared = results(p)[0].content as Record<string, unknown>;
        return [say('Here’s your order summary 👇')];
      },
    ];
    const [line, summary] = await c.say(
      'Deliver to 5 Ring Road, Bodija, Ibadan. I’ll pay by transfer',
    );
    expect(prepared).toMatchObject({ ready: true, total: '₦31,500' });
    expect(line.body.text).toBe('Here’s your order summary 👇');
    expect(summary.kind).toBe('buttons');
    expect(summary.body.text).toContain('2 × Agent Earbuds');
    expect(summary.body.text).toContain('Delivery — ₦1,500');
    expect(summary.body.text).toContain('*Total: ₦31,500*');
    expect(summary.body.text).toContain(
      'Deliver to: Tunde Bakare, 5 Ring Road, Bodija, Ibadan, Oyo',
    );
    const [confirm, cancel] = summary.body.buttons!;
    expect(confirm.title).toBe('Confirm & pay');
    expect(cancel.title).toBe('Cancel');

    // Nothing is ordered until the tap.
    const { userId, auth } = await c.session();
    expect(await prisma.order.count({ where: { customerId: userId } })).toBe(0);

    const [link] = await c.tap(confirm.id);
    expect(link.body.text).toMatch(
      /Order \*WT-\d{6}-[A-Z0-9]+\* is reserved for you\. Pay \*₦31,500\* here:/,
    );
    const order = await prisma.order.findFirstOrThrow({
      where: { customerId: userId },
      include: { payments: true },
    });
    expect(order).toMatchObject({
      channel: 'WHATSAPP',
      paymentMethod: 'TRANSFER',
      whatsappUpdates: true,
      paymentStatus: 'AWAITING_PAYMENT',
      grandTotalKobo: BigInt(naira(31_500)),
      addressLine: '5 Ring Road',
    });
    expect(link.body.text).toContain(order.payments[0].reference);

    // A second tap can't order twice.
    const [again] = await c.tap(confirm.id);
    expect(again.body.text).toContain(
      `That order (${order.ref}) was already placed`,
    );
    expect(await prisma.order.count({ where: { customerId: userId } })).toBe(1);

    // "I have paid" before paying: the model is told what happened and checks with the provider.
    let check: Record<string, unknown> = {};
    claude.steps = [
      (p) => {
        const note = p.messages[p.messages.length - 1];
        expect(note.role).toBe('system');
        expect(JSON.stringify(note.content)).toContain(
          `Order ${order.ref} was placed`,
        );
        expect(JSON.stringify(note.content)).toContain('NOT paid yet');
        return [use('check_payment', { order_ref: order.ref })];
      },
      (p) => {
        check = results(p)[0].content as Record<string, unknown>;
        return [
          say(
            'Paystack hasn’t confirmed it yet — you’ll get a message here once it does.',
          ),
        ];
      },
    ];
    await c.say('I have paid o');
    expect(check).toMatchObject({
      paid: false,
      payment_status: 'AWAITING_PAYMENT',
    });

    // Paystack (sandbox) confirms: the customer is told in WhatsApp, without the model.
    await api()
      .post(`/api/v1/dev/payments/sandbox/${order.payments[0].reference}`)
      .send({ outcome: 'success' })
      .expect(200);
    const after = await c.replies();
    expect(after.map((m) => m.body.text).join('\n')).toContain(
      `Payment of ₦31,500 received for order ${order.ref}. ✅`,
    );
    const web = await api()
      .get(`/api/v1/orders/${order.ref}`)
      .set('Authorization', auth)
      .expect(200);
    expect(web.body).toMatchObject({
      paymentStatus: 'PAID',
      channel: 'WHATSAPP',
    });

    // The cart was emptied by the order, on the website too.
    const cart = await api()
      .get('/api/v1/cart')
      .set('Authorization', auth)
      .expect(200);
    expect(cart.body).toMatchObject({ itemCount: 0 });
  });

  it('won’t place an order from a stale or changed summary', async () => {
    const c = chat(app, 'Ngozi Eze');
    const checkout = () => [
      () => [use('add_to_cart', { variant_id: f.buds.white, qty: 1 })],
      () => [
        use('prepare_checkout', {
          state: 'Lagos',
          area: 'Yaba',
          address_line: '2 Herbert Macaulay Way',
          payment_method: 'CARD',
        }),
      ],
      () => [say('Summary sent.')],
    ];
    claude.steps = checkout();
    const [, first] = await c.say('1 white earbuds to Yaba, card');
    claude.steps = checkout();
    const [, second] = await c.say('actually make it 2');
    expect(second.body.text).toContain('2 × Agent Earbuds');
    expect(second.body.text).toContain('Delivery — ₦3,000');

    const [old] = await c.tap(first.body.buttons![0].id);
    expect(old.body.text).toContain('out of date');

    // The cart changes after the summary: the tap is refused, nothing is ordered.
    const { userId, auth } = await c.session();
    await api()
      .patch(`/api/v1/cart/items/${f.buds.white}`)
      .set('Authorization', auth)
      .send({ qty: 1 })
      .expect(200);
    const [changed] = await c.tap(second.body.buttons![0].id);
    expect(changed.body.text).toContain('changed since I sent that summary');
    expect(await prisma.order.count({ where: { customerId: userId } })).toBe(0);

    // Cancel is honoured too; the next turn tells the model.
    claude.steps = [
      () => [
        use('prepare_checkout', {
          state: 'Lagos',
          area: 'Yaba',
          address_line: '2 Herbert Macaulay Way',
          payment_method: 'CARD',
        }),
      ],
      () => [say('Summary sent.')],
    ];
    const [, third] = await c.say('ok send it again');
    const [cancelled] = await c.tap(third.body.buttons![1].id);
    expect(cancelled.body.text).toContain('I haven’t placed the order');
    claude.steps = [
      (p) => {
        expect(
          JSON.stringify(p.messages[p.messages.length - 1].content),
        ).toContain('tapped Cancel');
        return [say('No problem.')];
      },
    ];
    await c.say('thanks');
    expect(await prisma.order.count({ where: { customerId: userId } })).toBe(0);
  });

  it('asks for what checkout still needs instead of guessing', async () => {
    const c = chat(app, 'WakaTrade customer');
    let res: { content: unknown; is_error?: boolean }[] = [];
    claude.steps = [
      () => [use('add_to_cart', { variant_id: f.buds.black, qty: 1 })],
      () => [
        use('prepare_checkout', {
          state: 'Kano',
          area: 'Nassarawa',
          payment_method: 'CARD',
        }),
      ],
      (p) => {
        res = results(p);
        return [
          use('prepare_checkout', {
            state: 'Atlantis',
            area: 'Somewhere',
            contact_name: 'Musa',
            payment_method: 'CARD',
          }),
        ];
      },
      (p) => {
        res.push(...results(p));
        return [
          use('prepare_checkout', {
            state: 'Kano',
            area: 'Nassarawa',
            contact_name: 'Musa',
            payment_method: 'CARD',
          }),
        ];
      },
      (p) => {
        res.push(...results(p));
        return [
          say(
            'Ibadan Sounds doesn’t deliver to Kano, but you can pick up in Ibadan.',
          ),
        ];
      },
    ];
    const replies = await c.say('send 1 black earbuds to Kano');
    expect(replies).toHaveLength(1); // no summary or buttons were sent
    expect(res[0]).toMatchObject({ is_error: true });
    expect(String(res[0].content)).toContain('name to put on the order');
    expect(String(res[1].content)).toContain('must be a Nigerian state');
    // The store doesn't deliver there: pickup is offered, not silently chosen.
    expect(res[2].content).toMatchObject({ ready: false });
    expect(JSON.stringify(res[2].content)).toContain('doesn’t deliver to Kano');
    expect(JSON.stringify(res[2].content)).toContain('12 Dugbe Market Road');
  });

  it('applies a promotion code the customer gives, shown in the summary and the order', async () => {
    const code = `WA${f.tag.toUpperCase()}`;
    const promo = await prisma.promotion.create({
      data: {
        merchantId: f.oyoShop.id,
        name: 'WhatsApp test',
        code,
        type: 'FIXED',
        amountOffKobo: BigInt(naira(2_000)),
        startsAt: new Date(Date.now() - 60_000),
        perCustomerLimit: 1,
        createdById: (await prisma.user.findFirstOrThrow()).id,
      },
    });
    try {
      const c = chat(app, 'Ngozi Eze');
      const checkout = (promo_code: string) =>
        use('prepare_checkout', {
          state: 'Oyo',
          area: 'Bodija, Ibadan',
          address_line: '5 Ring Road',
          payment_method: 'CARD',
          promo_code,
        });
      let res: { content: unknown; is_error?: boolean }[] = [];
      claude.steps = [
        () => [use('add_to_cart', { variant_id: f.buds.black, qty: 1 })],
        () => [checkout('NOTACODE')],
        (p) => {
          res = results(p);
          return [checkout(code.toLowerCase())];
        },
        (p) => {
          res.push(...results(p));
          return [say('Here’s your order with the discount 👇')];
        },
      ];
      const [, summary] = await c.say(
        'Earbuds to 5 Ring Road, Bodija. Card. Code notacode',
      );
      expect(res[0].content).toMatchObject({ ready: false });
      expect(JSON.stringify(res[0].content)).toContain('isn’t valid');
      // ₦15,000 + ₦1,500 delivery − ₦2,000
      expect(res[1].content).toMatchObject({ ready: true, total: '₦14,500' });
      expect(summary.body.text).toContain(`Promotion (${code}) — −₦2,000`);
      expect(summary.body.text).toContain('*Total: ₦14,500*');

      await c.tap(summary.body.buttons![0].id);
      const { userId } = await c.session();
      const order = await prisma.order.findFirstOrThrow({
        where: { customerId: userId },
      });
      expect(order).toMatchObject({
        promoCode: code,
        discountTotalKobo: BigInt(naira(2_000)),
        grandTotalKobo: BigInt(naira(14_500)),
      });
      expect(
        (await prisma.promotion.findUniqueOrThrow({ where: { id: promo.id } }))
          .usedCount,
      ).toBe(1);
    } finally {
      await prisma.promotion.update({
        where: { id: promo.id },
        data: { active: false },
      });
    }
  });

  it('understands the usual names for Abuja', async () => {
    const c = chat(app);
    const seen: { content: unknown; is_error?: boolean }[] = [];
    claude.steps = [
      () => [
        use('search_products', { query: f.tag, delivers_to_state: 'Abuja' }),
        use('search_products', { query: f.tag, delivers_to_state: 'FCT' }),
        use('search_products', {
          query: f.tag,
          delivers_to_state: 'Federal Capital Territory',
        }),
      ],
      (p) => {
        seen.push(...results(p));
        return [say('None of these stores deliver to Abuja yet.')];
      },
    ];
    await c.say(`earbuds ${f.tag} delivered to Abuja`);
    expect(seen).toHaveLength(3);
    for (const r of seen) {
      expect(r.is_error).toBeFalsy();
      expect(r.content).toMatchObject({ total: 0 }); // fixture stores don't deliver there
    }
  });

  it('hands over to a person and goes quiet', async () => {
    const c = chat(app, 'Aisha Bello');
    claude.steps = [
      () => [
        use('handover_to_human', {
          reason: 'delivery_problem',
          summary: 'Customer says order WT-261108-ABCD arrived damaged.',
        }),
      ],
      (p) => {
        const hint = (results(p)[0].content as { reply_hint: string })
          .reply_hint;
        return [
          say(`Sorry about that. I’ve passed you to our support team. ${hint}`),
        ];
      },
    ];
    const [reply] = await c.say('my order came broken');
    expect(reply.body.text).toContain('passed you to our support team');
    const h = await prisma.supportHandover.findFirstOrThrow({
      where: { phone: c.phone },
    });
    expect(h).toMatchObject({ status: 'OPEN', reason: 'delivery_problem' });
    expect(h.conversationId).not.toBeNull();
    // No scripted steps left: a model call now would fail the test.
    expect(await c.say('hello?')).toEqual([]);
  });

  it('falls back to the menu when the API fails, keeping the history valid', async () => {
    const c = chat(app);
    claude.steps = [
      () => [use('search_products', { query: `earbuds ${f.tag}` })],
      () => new Error('overloaded'),
    ];
    const [reply] = await c.say(`earbuds ${f.tag}`);
    expect(reply.body.text).toContain('Here’s what I found');
    const conv = await prisma.agentConversation.findFirstOrThrow({
      where: { phone: c.phone },
    });
    const msgs = conv.messages as unknown as Anthropic.Beta.BetaMessageParam[];
    expect(msgs.map((m) => m.role)).toEqual([
      'user',
      'system',
      'assistant',
      'user',
      'assistant',
    ]);
    expect(JSON.stringify(msgs[4].content)).toContain('Here’s what I found');

    // The next turn continues from that history.
    claude.steps = [
      (p) => {
        expect(p.messages.slice(0, 5)).toEqual(msgs);
        return [say('Which one would you like?')];
      },
    ];
    const [next] = await c.say('ok');
    expect(next.body.text).toBe('Which one would you like?');
  });
});
