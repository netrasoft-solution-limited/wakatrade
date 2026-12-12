/**
 * WhatsApp assistant in menu mode (no AI key): the keyword fallback (PRD §7.3),
 * smarter search, the shared cart, and human handover (PRD §7.5).
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { CLAUDE_CLIENT } from '../src/agent/claude-brain';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/main';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  chat,
  createFixture,
  naira,
  removeFixture,
  staffAuth,
  type Fixture,
} from './agent-fixtures';

type Summary = { id: string; name: string; inStock: boolean };

describe('WhatsApp assistant — menu mode and search', () => {
  let app: INestApplication<App>;
  let f: Fixture;
  const api = () => request(app.getHttpServer());

  beforeAll(async () => {
    // Menu mode whatever the local .env says.
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(CLAUDE_CLIENT)
      .useValue(null)
      .compile();
    app = moduleRef.createNestApplication({ rawBody: true });
    configureApp(app);
    await app.init();
    f = await createFixture(app);
  });

  afterAll(async () => {
    await removeFixture(app, f);
    await app.close();
  });

  describe('search', () => {
    const search = async (query: Record<string, string | number | boolean>) =>
      (
        (await api().get('/api/v1/products').query(query).expect(200)).body as {
          items: Summary[];
        }
      ).items.map((p) => p.name);

    it('matches local words and synonyms', async () => {
      const names = await search({ q: `earpiece ${f.tag}` });
      expect(names).toContain(`Agent Earbuds ${f.tag}`);
      expect(await search({ q: `airpods ${f.tag}` })).toHaveLength(4);
      // Every word must still match: an unrelated word finds nothing.
      expect(await search({ q: `keyboard ${f.tag}` })).toEqual([]);
    });

    it('filters by budget, stock and delivery state', async () => {
      const q = { q: f.tag };
      expect(await search({ ...q, maxPriceKobo: naira(20_000) })).not.toContain(
        `Agent Earbuds Max ${f.tag}`,
      );
      expect(await search({ ...q, minPriceKobo: naira(20_000) })).toEqual([
        `Agent Earbuds Max ${f.tag}`,
      ]);
      expect(await search({ ...q, inStock: true })).not.toContain(
        `Agent Earbuds Mini ${f.tag}`,
      );
      const oyo = await search({ ...q, deliversTo: 'Oyo' });
      expect(oyo).not.toContain(`Agent Earbuds Lagos ${f.tag}`);
      expect(oyo).toHaveLength(3);
      await api()
        .get('/api/v1/products')
        .query({ deliversTo: 'Atlantis' })
        .expect(400);
    });
  });

  it('greets, searches, shows a product and adds to the cart the website sees', async () => {
    const c = chat(app);
    const [hello] = await c.say('Hi');
    expect(hello.kind).toBe('buttons');
    expect(hello.body.text).toContain('Hi Kemi');
    expect(hello.body.buttons?.map((b) => b.title)).toEqual([
      '🔍 Search',
      '🛒 My cart',
      '📦 My orders',
    ]);

    const [results] = await c.say(`earpiece ${f.tag}`);
    expect(results.body.text).toContain('Here’s what I found');
    // In-stock listings come first; prices are the catalogue's.
    expect(results.body.text).toMatch(
      new RegExp(`1\\.\\* Agent Earbuds( Lagos| Max)? ${f.tag}`),
    );
    expect(results.body.text).toContain('(sold out)');
    const lines = results.body.text!.split('\n').filter((l) => /^\*\d/.test(l));
    const n =
      lines.findIndex((l) => l.includes(`Agent Earbuds ${f.tag} —`)) + 1;
    expect(lines[n - 1]).toContain('₦15,000');

    const [details] = await c.say(String(n));
    expect(details.body.text).toContain(`*Agent Earbuds ${f.tag}*`);
    expect(details.body.text).toContain('verified seller');
    expect(details.body.text).toContain('*2.* White — ₦15,000');
    expect(details.body.text).toContain(`/product/${f.buds.productId}`);

    const [added] = await c.say('add 2 x 2');
    expect(added.body.text).toContain('Added to your cart');
    expect(added.body.text).toContain('2 items (₦30,000)');

    // Too many: the cart's own rule is explained, not invented.
    const [tooMany] = await c.say('add 2 x 9');
    expect(tooMany.body.text).toContain('Only 5 available');

    // The same cart on the website, after signing in with this number.
    const { auth } = await c.session();
    const web = await api()
      .get('/api/v1/cart')
      .set('Authorization', auth)
      .expect(200);
    expect(web.body).toMatchObject({
      itemCount: 2,
      subtotalKobo: naira(30_000),
    });

    const [cart] = await c.say('cart');
    expect(cart.body.text).toContain('2 × Agent Earbuds');
    expect(cart.body.text).toContain('(White)');
    const [checkout] = await c.say('checkout');
    expect(checkout.body.text).toContain('/checkout');
    const [removed] = await c.say('remove 1');
    expect(removed.body.text).toContain('Your cart is empty');
  });

  it('pages through results and says when nothing matches', async () => {
    const c = chat(app);
    await c.say('hello');
    const [none] = await c.say(`flux capacitor ${f.tag}`);
    expect(none.body.text).toContain('I couldn’t find anything');
    const [orders] = await c.say('orders');
    expect(orders.body.text).toContain('don’t have any orders');
    const [paid] = await c.say('I have paid');
    expect(paid.body.text).toContain('don’t see an order waiting for payment');
  });

  it('hands over to a person, stays silent, and comes back when resolved', async () => {
    const c = chat(app, 'Bola Ahmed');
    await c.say('hi');
    const [handed] = await c.say('I want to talk to a human');
    expect(handed.body.text).toContain(
      'passing you to a WakaTrade support person',
    );

    // While a person owns the chat, the assistant doesn't answer.
    expect(await c.say('hello? anybody?')).toEqual([]);
    expect(await c.say(`earbuds ${f.tag}`)).toEqual([]);

    const support = await staffAuth(app, 'SUPPORT');
    const list = await api()
      .get('/api/v1/admin/support/handovers')
      .set('Authorization', support)
      .expect(200);
    const h = (
      list.body as { id: string; phone: string; reason: string }[]
    ).find((x) => x.phone === c.phone)!;
    expect(h.reason).toBe('customer_asked');

    const detail = await api()
      .get(`/api/v1/admin/support/handovers/${h.id}`)
      .set('Authorization', support)
      .expect(200);
    const texts = (
      detail.body as { messages: { text: string }[] }
    ).messages.map((m) => m.text);
    expect(texts).toEqual(
      expect.arrayContaining(['I want to talk to a human', 'hello? anybody?']),
    );

    await api()
      .post(`/api/v1/admin/support/handovers/${h.id}/reply`)
      .set('Authorization', support)
      .send({ text: 'Hi Bola, I’m Ada from WakaTrade. How can I help?' })
      .expect(200);
    const [fromAda] = await c.replies();
    expect(fromAda.body.text).toContain('Ada from WakaTrade');

    await api()
      .post(`/api/v1/admin/support/handovers/${h.id}/resolve`)
      .set('Authorization', support)
      .send({ note: 'Answered a question about delivery times' })
      .expect(200);
    await api()
      .post(`/api/v1/admin/support/handovers/${h.id}/resolve`)
      .set('Authorization', support)
      .send({ note: 'Second time' })
      .expect(409);
    const [back] = await c.replies();
    expect(back.body.text).toContain(
      'back with the WakaTrade shopping assistant',
    );
    const [answer] = await c.say(`earbuds ${f.tag}`);
    expect(answer.body.text).toContain('Here’s what I found');

    const audit = await app.get(PrismaService).auditLog.findMany({
      where: { targetType: 'SupportHandover', targetId: h.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(audit.map((a) => a.action)).toEqual([
      'handover.replied',
      'handover.resolved',
    ]);

    // Customers can't reach the support inbox.
    const { auth } = await c.session();
    await api()
      .get('/api/v1/admin/support/handovers')
      .set('Authorization', auth)
      .expect(403);
  });

  it('ignores buttons that aren’t its own and answers stale confirmations', async () => {
    const c = chat(app);
    // A button that isn't ours is ignored; a stale confirm button is answered.
    expect(await c.tap('something:else')).toEqual([]);
    const [stale] = await c.tap(
      'agent:confirm:00000000-0000-4000-8000-000000000000',
    );
    expect(stale.body.text).toContain('expired');
  });
});
