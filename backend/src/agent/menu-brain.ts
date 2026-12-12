import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env';
import type { OutboundWhatsApp } from '../messaging/messaging.service';
import { RedisService } from '../redis/redis.service';
import { ShoppingTools, ToolError, type Shopper } from './shopping-tools';

/** What the last menu reply listed, so "2" or "add 1" can refer to it. */
type MenuState = {
  mode: 'results' | 'product' | 'cart' | null;
  query?: string;
  page?: number;
  results?: string[];
  productId?: string;
  variants?: string[];
  cartLines?: string[];
};

export const MENU_PREFIX = 'menu:';
const stateKey = (phone: string) => `agent:menu:${phone}`;
const STATE_TTL_S = 24 * 3600;

// Whole-message matches only, so "help me find earbuds" is still a search.
const GREETING =
  /^(hi+|hello|hey|hiya|menu|start|help|good (morning|afternoon|evening)|how far|bawo|sannu|ndewo)( wakatrade)?[\s!.,?]*$/i;
const HUMAN =
  /^(i (want|need) (to )?(talk|speak) to |talk to |speak to |can i (talk|speak) to )?(a )?(human|person|real person|agent|customer care|customer service|support)( please)?[\s!.]*$|\bcomplain/i;
const PAID =
  /\b(i('ve| have)? paid|i don pay|payment (done|made|sent)|have paid)\b/i;

type Reply = OutboundWhatsApp[];

/**
 * Keyword menu (PRD §7.3: "menu-based navigation as a reliable fallback"). Used when
 * no AI is configured or the AI is unavailable. It uses the same tools as the AI,
 * so it can only say what the catalogue, cart and orders say.
 */
@Injectable()
export class MenuBrain {
  constructor(
    private readonly tools: ShoppingTools,
    private readonly redis: RedisService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  private async load(phone: string): Promise<MenuState> {
    const raw = await this.redis.client.get(stateKey(phone));
    return raw ? (JSON.parse(raw) as MenuState) : { mode: null };
  }

  private save(phone: string, state: MenuState) {
    return this.redis.client.set(
      stateKey(phone),
      JSON.stringify(state),
      'EX',
      STATE_TTL_S,
    );
  }

  welcome(s: Shopper): OutboundWhatsApp {
    const first =
      s.name && s.name !== 'WakaTrade customer'
        ? ` ${s.name.split(' ')[0]}`
        : '';
    return {
      kind: 'buttons',
      text: `Hi${first} 👋 I’m WakaTrade’s shopping assistant.\n\nType what you’re looking for — e.g. *wireless earbuds* or *juice* — or tap a button.`,
      buttons: [
        { id: `${MENU_PREFIX}search`, title: '🔍 Search' },
        { id: `${MENU_PREFIX}cart`, title: '🛒 My cart' },
        { id: `${MENU_PREFIX}orders`, title: '📦 My orders' },
      ],
    };
  }

  /** A menu button tap, as the text it stands for. */
  static buttonText(buttonId: string): string | null {
    if (!buttonId.startsWith(MENU_PREFIX)) return null;
    return (
      { search: 'search', cart: 'cart', orders: 'orders', home: 'menu' }[
        buttonId.slice(MENU_PREFIX.length)
      ] ?? 'menu'
    );
  }

  async reply(s: Shopper, input: string): Promise<Reply> {
    const text = input.trim().replace(/\s+/g, ' ');
    const lower = text.toLowerCase();
    const state = await this.load(s.phone);
    try {
      if (!text || GREETING.test(lower)) return [this.welcome(s)];
      if (lower === 'search')
        return [
          {
            kind: 'text',
            text: 'What are you looking for? Type a product name, e.g. *earbuds*, *usb-c cable* or *juice*.',
          },
        ];
      if (HUMAN.test(lower)) return await this.handover(s, text);
      if (PAID.test(lower)) return await this.paid(s);
      if (/^(cart|my cart|basket|view cart)$/.test(lower))
        return await this.cart(s, state);
      if (/^(orders?|my orders?|track( my order)?|order status)$/.test(lower))
        return await this.orders(s);
      if (/^(check ?out|pay|buy)$/.test(lower)) return this.checkout();
      if (/^(pay ?link|payment link)$/.test(lower))
        return await this.payLink(s);
      if (/^clear cart$/.test(lower)) {
        await this.tools.run(s, 'clear_cart', {});
        return [{ kind: 'text', text: 'Your cart is now empty.' }];
      }
      if (/^(more|next|show more)$/.test(lower) && state.query !== undefined)
        return await this.search(s, state.query, (state.page ?? 1) + 1);

      const remove = /^(remove|delete) (\d{1,2})$/.exec(lower);
      if (remove) return await this.remove(s, state, Number(remove[2]));

      const add = /^add (\d{1,2})(?: ?(?:x|qty|×) ?(\d{1,2}))?$/.exec(lower);
      if (add)
        return await this.add(s, state, Number(add[1]), Number(add[2] ?? 1));

      if (/^\d{1,2}$/.test(lower)) {
        const n = Number(lower);
        if (state.mode === 'product') return await this.add(s, state, n, 1);
        if (state.mode === 'results') return await this.show(s, state, n);
        return [
          {
            kind: 'text',
            text: 'Type what you’re looking for, or *menu* to see options.',
          },
        ];
      }
      return await this.search(s, text.slice(0, 100), 1);
    } catch (e) {
      if (e instanceof ToolError) return [{ kind: 'text', text: e.message }];
      throw e;
    }
  }

  private async search(
    s: Shopper,
    query: string,
    page: number,
  ): Promise<Reply> {
    const r = (await this.tools.run(s, 'search_products', {
      query,
      page,
    })) as Awaited<ReturnType<ShoppingTools['search']>>;
    if (!r.results.length) {
      await this.save(s.phone, { mode: null });
      return [
        {
          kind: 'text',
          text:
            page > 1
              ? 'That’s everything I found.'
              : `I couldn’t find anything for “${query}”. Try a different word, e.g. *earbuds*, *cable*, *drinks*.`,
        },
      ];
    }
    await this.save(s.phone, {
      mode: 'results',
      query,
      page,
      results: r.results.map((p) => p.product_id),
    });
    const lines = r.results.map(
      (p, i) =>
        `*${i + 1}.* ${p.name} — ${p.price_varies_by_option ? 'from ' : ''}${p.from_price}${p.in_stock ? '' : ' (sold out)'}\n    ${p.store}${p.store_verified ? ' ✓' : ''}`,
    );
    return [
      {
        kind: 'text',
        text: `${page > 1 ? 'More' : 'Here’s what I found'} for “${query}”:\n\n${lines.join('\n')}\n\nReply with a number to see details${r.has_more ? ', or *more* for more results' : ''}.`,
      },
    ];
  }

  private async show(s: Shopper, state: MenuState, n: number): Promise<Reply> {
    const productId = state.results?.[n - 1];
    if (!productId)
      return [
        {
          kind: 'text',
          text: `Pick a number from 1 to ${state.results?.length ?? 0}.`,
        },
      ];
    const p = (await this.tools.run(s, 'get_product', {
      product_id: productId,
    })) as Awaited<ReturnType<ShoppingTools['product']>>;
    await this.save(s.phone, {
      ...state,
      mode: 'product',
      productId,
      variants: p.variants.map((v) => v.variant_id),
    });
    const options = p.variants.map((v, i) =>
      p.variants.length === 1 && !v.option
        ? `Price: *${v.price}*${v.in_stock ? '' : ' (sold out)'}`
        : `*${i + 1}.* ${v.option ?? 'Standard'} — ${v.price}${v.in_stock ? '' : ' (sold out)'}`,
    );
    const desc =
      p.description.length > 220
        ? `${p.description.slice(0, 217)}…`
        : p.description;
    return [
      {
        kind: 'text',
        text: [
          `*${p.name}*`,
          `${p.store.name}${p.store.verified ? ' (verified seller ✓)' : ''}, ${p.store.city}`,
          '',
          desc,
          '',
          ...options,
          '',
          p.variants.length === 1
            ? 'Reply *1* to add it to your cart.'
            : 'Reply with the option number to add it, e.g. *1*, or *add 1 x 2* for two.',
          p.link,
        ].join('\n'),
      },
    ];
  }

  private async add(
    s: Shopper,
    state: MenuState,
    n: number,
    qty: number,
  ): Promise<Reply> {
    const variantId =
      state.mode === 'product' ? state.variants?.[n - 1] : undefined;
    if (!variantId)
      return [
        {
          kind: 'text',
          text: 'Open a product first (reply with its number from the results), then pick an option.',
        },
      ];
    const c = (await this.tools.run(s, 'add_to_cart', {
      variant_id: variantId,
      qty,
    })) as Awaited<ReturnType<ShoppingTools['cart']>>;
    return [
      {
        kind: 'buttons',
        text: `Added to your cart ✅ You now have ${c.item_count} ${c.item_count === 1 ? 'item' : 'items'} (${c.subtotal}).`,
        buttons: [
          { id: `${MENU_PREFIX}cart`, title: '🛒 View cart' },
          { id: `${MENU_PREFIX}search`, title: '🔍 Keep shopping' },
        ],
      },
    ];
  }

  private async cart(s: Shopper, state: MenuState): Promise<Reply> {
    const c = (await this.tools.run(s, 'view_cart', {})) as Awaited<
      ReturnType<ShoppingTools['cart']>
    >;
    if (!c.item_count)
      return [
        {
          kind: 'text',
          text: 'Your cart is empty. Type what you’re looking for to start shopping.',
        },
      ];
    const ids: string[] = [];
    const lines: string[] = ['*Your cart*'];
    for (const g of c.stores) {
      lines.push('', `_${g.store}_`);
      for (const i of g.items) {
        ids.push(i.variant_id);
        lines.push(
          `*${ids.length}.* ${i.qty} × ${i.name}${i.option ? ` (${i.option})` : ''} — ${i.line_total}${i.problem ? `\n    ⚠️ ${i.problem}` : ''}`,
        );
      }
    }
    lines.push(
      '',
      `Subtotal: *${c.subtotal}* (delivery is added at checkout)`,
      '',
      'Reply *checkout* to pay, or *remove 1* to remove an item.',
    );
    await this.save(s.phone, { ...state, mode: 'cart', cartLines: ids });
    return [{ kind: 'text', text: lines.join('\n') }];
  }

  private async remove(
    s: Shopper,
    state: MenuState,
    n: number,
  ): Promise<Reply> {
    const variantId =
      state.mode === 'cart' ? state.cartLines?.[n - 1] : undefined;
    if (!variantId)
      return [
        {
          kind: 'text',
          text: 'Reply *cart* first, then *remove* with the item number.',
        },
      ];
    await this.tools.run(s, 'set_cart_quantity', {
      variant_id: variantId,
      qty: 0,
    });
    return this.cart(s, state);
  }

  private checkout(): Reply {
    const web = this.config.get('WEB_URL', { infer: true });
    return [
      {
        kind: 'text',
        text: `To choose delivery and pay, open:\n${web}/checkout\n\nTap *Continue with WhatsApp* to sign in — your cart is already there.`,
      },
    ];
  }

  private async orders(s: Shopper): Promise<Reply> {
    const r = (await this.tools.run(s, 'my_orders', {})) as {
      orders: { order_ref: string; total: string; status: string }[];
    };
    if (!r.orders.length)
      return [{ kind: 'text', text: 'You don’t have any orders yet.' }];
    return [
      {
        kind: 'text',
        text: `*Your recent orders*\n\n${r.orders.map((o) => `*${o.order_ref}* — ${o.total}\n${o.status}`).join('\n\n')}`,
      },
    ];
  }

  /** "I have paid": ask the provider, never take the customer's word (PRD §7.6). */
  private async paid(s: Shopper): Promise<Reply> {
    const r = (await this.tools.run(s, 'my_orders', {})) as {
      orders: { order_ref: string; status: string }[];
    };
    const waiting = r.orders.find((o) =>
      o.status.startsWith('waiting for payment'),
    );
    if (!waiting)
      return [
        {
          kind: 'text',
          text: 'I don’t see an order waiting for payment. Reply *orders* to see your orders.',
        },
      ];
    const c = (await this.tools.run(s, 'check_payment', {
      order_ref: waiting.order_ref,
    })) as { paid: boolean };
    return [
      {
        kind: 'text',
        text: c.paid
          ? `Payment for *${waiting.order_ref}* is confirmed ✅`
          : `I’ve checked with Paystack: payment for *${waiting.order_ref}* isn’t confirmed yet. Transfers can take a few minutes — you’ll get a message here as soon as it is.`,
      },
    ];
  }

  private async payLink(s: Shopper): Promise<Reply> {
    const r = (await this.tools.run(s, 'my_orders', {})) as {
      orders: { order_ref: string; status: string }[];
    };
    const waiting = r.orders.find((o) =>
      o.status.startsWith('waiting for payment'),
    );
    if (!waiting)
      return [
        { kind: 'text', text: 'I don’t see an order waiting for payment.' },
      ];
    await this.tools.run(s, 'resend_payment_link', {
      order_ref: waiting.order_ref,
    });
    return [];
  }

  private async handover(s: Shopper, text: string): Promise<Reply> {
    const r = (await this.tools.run(s, 'handover_to_human', {
      reason: /complain/i.test(text) ? 'complaint' : 'customer_asked',
      summary: `Customer wrote: “${text.slice(0, 300)}”`,
    })) as { reply_hint: string };
    return [
      {
        kind: 'text',
        text: `I’m passing you to a WakaTrade support person. ${r.reply_hint}`,
      },
    ];
  }
}
