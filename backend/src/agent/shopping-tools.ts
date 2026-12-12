import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type Anthropic from '@anthropic-ai/sdk';
import { CartService } from '../cart/cart.service';
import { CatalogueService } from '../catalogue/catalogue.service';
import { SORTS, type Sort } from '../catalogue/catalogue.dto';
import { CheckoutService } from '../checkout/checkout.service';
import { NIGERIAN_STATES } from '../common/nigeria';
import { naira } from '../common/money';
import type { Env } from '../config/env';
import type { OutboundWhatsApp } from '../messaging/messaging.service';
import { PaymentsService } from '../payments/payments.service';
import {
  CheckoutConfirmation,
  clientMessage,
} from './checkout-confirmation.service';
import { HandoverService } from './handover.service';
import { StoreMessagesService } from '../messages/store-messages.service';
import { optionLabel, orderStatusText } from './wording';

/** Who the assistant is acting for. Built by the server from the verified WhatsApp number. */
export type Shopper = {
  userId: string;
  phone: string;
  name: string;
  cartId: string;
  conversationId: string | null;
  /** Messages a tool wants sent after the assistant's reply (e.g. the confirm buttons). */
  outbox: OutboundWhatsApp[];
};

/** A refusal the customer should hear about, e.g. "Only 2 left". Returned to the model as an error result. */
export class ToolError extends Error {}

const SEARCH_PAGE = 6;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ORDER_REF = /^WT-\d{6}-[A-Z0-9]{4,8}$/;
const SLUG = /^[a-z0-9-]{1,60}$/;

/* ---------- input checks: the model's arguments are never trusted ---------- */

type Input = Record<string, unknown>;

function str(
  i: Input,
  key: string,
  opts: { min?: number; max: number; optional?: boolean },
) {
  const v = i[key];
  if (v === undefined || v === null || v === '') {
    if (opts.optional) return undefined;
    throw new ToolError(`${key} is required`);
  }
  if (typeof v !== 'string') throw new ToolError(`${key} must be text`);
  const t = v.trim();
  if (t.length < (opts.min ?? 1) || t.length > opts.max)
    throw new ToolError(
      `${key} must be ${opts.min ?? 1}–${opts.max} characters`,
    );
  return t;
}

function int(
  i: Input,
  key: string,
  min: number,
  max: number,
  fallback?: number,
) {
  const v = i[key];
  if (v === undefined || v === null) {
    if (fallback !== undefined) return fallback;
    throw new ToolError(`${key} is required`);
  }
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max)
    throw new ToolError(`${key} must be a whole number from ${min} to ${max}`);
  return v;
}

function money(i: Input, key: string) {
  const v = i[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 100_000_000)
    throw new ToolError(`${key} must be an amount in naira`);
  return Math.round(v * 100);
}

function id(i: Input, key: string) {
  const v = str(i, key, { max: 36 })!;
  if (!UUID.test(v))
    throw new ToolError(`${key} must be an id from an earlier tool result`);
  return v;
}

/** Names people use for the capital, all meaning the "FCT Abuja" state entry. */
const FCT_ALIASES = [
  'fct',
  'abuja',
  'fct abuja',
  'abuja fct',
  'federal capital territory',
];

function state(i: Input, key: string, optional = false) {
  const v = str(i, key, { max: 40, optional });
  if (v === undefined) return undefined;
  const wanted = v
    .toLowerCase()
    .replace(/\s+state$/, '')
    .replace(/[,.]/g, '')
    .trim();
  const match = FCT_ALIASES.includes(wanted)
    ? 'FCT Abuja'
    : NIGERIAN_STATES.find((s) => s.toLowerCase() === wanted);
  if (!match)
    throw new ToolError(
      `${key} must be a Nigerian state, e.g. Lagos, Oyo or FCT Abuja`,
    );
  return match;
}

/* ---------- tool definitions the model sees ---------- */

export const TOOLS: Anthropic.Beta.BetaTool[] = [
  {
    name: 'search_products',
    description:
      'Search the WakaTrade catalogue. Returns at most 6 live listings with their real "from" prices and stock. Use short keyword queries (e.g. "earbuds", "usb-c cable", "juice"); local words and synonyms are understood. Filter by budget or delivery state when the customer mentions them. Use page for "show me more".',
    input_schema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description:
            'Keywords, 1–100 characters. Empty string to browse a category.',
        },
        category: {
          type: 'string',
          description: 'Category slug from list_categories.',
        },
        min_price_naira: { type: 'number' },
        max_price_naira: { type: 'number' },
        delivers_to_state: {
          type: 'string',
          description:
            'Nigerian state the customer wants delivery to, e.g. "Oyo".',
        },
        in_stock_only: { type: 'boolean' },
        sort: { type: 'string', enum: [...SORTS] },
        page: { type: 'integer', minimum: 1 },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_product',
    description:
      'Full details of one listing: description, every variant with price and stock, the seller, whether they are verified, delivery fees by state and pickup. Call this before quoting a variant price or adding to cart.',
    input_schema: {
      type: 'object',
      properties: { product_id: { type: 'string' } },
      required: ['product_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_categories',
    description: 'All product categories with their slugs.',
    input_schema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'view_cart',
    description:
      'The customer’s cart (shared with the website), grouped by store, with live prices and any problems (sold out, price changed, less stock).',
    input_schema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'add_to_cart',
    description:
      'Add a variant to the cart. Only after the customer clearly asked to add it. qty adds to any quantity already in the cart.',
    input_schema: {
      type: 'object',
      properties: {
        variant_id: { type: 'string' },
        qty: { type: 'integer', minimum: 1, maximum: 20 },
      },
      required: ['variant_id', 'qty'],
      additionalProperties: false,
    },
  },
  {
    name: 'set_cart_quantity',
    description: 'Set the quantity of a cart line. qty 0 removes it.',
    input_schema: {
      type: 'object',
      properties: {
        variant_id: { type: 'string' },
        qty: { type: 'integer', minimum: 0, maximum: 20 },
      },
      required: ['variant_id', 'qty'],
      additionalProperties: false,
    },
  },
  {
    name: 'accept_cart_changes',
    description:
      'When view_cart shows problems and the customer agrees: accept the new prices, reduce quantities to what is available, and drop sold-out items.',
    input_schema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'clear_cart',
    description: 'Empty the cart. Only when the customer explicitly asks.',
    input_schema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'prepare_checkout',
    description:
      'Price the whole cart for the customer’s address and send them a summary with "Confirm & pay" and "Cancel" buttons. Nothing is ordered or charged until the customer taps Confirm & pay themselves; you cannot confirm for them. If it returns problems, explain them and ask what to change.',
    input_schema: {
      type: 'object',
      properties: {
        state: {
          type: 'string',
          description: 'Nigerian state, e.g. "Lagos"; Abuja is "FCT Abuja".',
        },
        area: {
          type: 'string',
          description: 'Town or area, e.g. "Bodija, Ibadan".',
        },
        address_line: {
          type: 'string',
          description: 'Street address. Required unless every store is pickup.',
        },
        instructions: {
          type: 'string',
          description: 'Optional delivery note.',
        },
        contact_name: {
          type: 'string',
          description: 'Name for the delivery, if the customer gave one.',
        },
        pickup_from_stores: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Store slugs the customer will collect from instead of delivery.',
        },
        payment_method: { type: 'string', enum: ['CARD', 'TRANSFER', 'USSD'] },
        promo_code: {
          type: 'string',
          description:
            'A promotion code the customer gave, exactly as they typed it. Automatic store promotions apply without one.',
        },
      },
      required: ['state', 'area', 'payment_method'],
      additionalProperties: false,
    },
  },
  {
    name: 'my_orders',
    description:
      'The customer’s recent orders, or one order by reference, with payment, seller and delivery status. Never guess an order status; call this.',
    input_schema: {
      type: 'object',
      properties: {
        order_ref: { type: 'string', description: 'e.g. WT-261108-K7Q2' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'check_payment',
    description:
      'Ask the payment provider again whether an order is paid. Use when the customer says they have paid. Only the result of this tool can say a payment succeeded.',
    input_schema: {
      type: 'object',
      properties: { order_ref: { type: 'string' } },
      required: ['order_ref'],
      additionalProperties: false,
    },
  },
  {
    name: 'resend_payment_link',
    description:
      'Send a fresh payment link for an unpaid order that is still within its payment window.',
    input_schema: {
      type: 'object',
      properties: { order_ref: { type: 'string' } },
      required: ['order_ref'],
      additionalProperties: false,
    },
  },
  {
    name: 'message_store',
    description:
      'Send the customer’s message to a store they bought from, about that order. Pass the customer’s own words, not a summary. The store replies on WhatsApp through WakaTrade; neither side sees the other’s number. If the order has several stores, say which store.',
    input_schema: {
      type: 'object',
      properties: {
        order_ref: {
          type: 'string',
          description:
            'e.g. WT-261108-K7Q2 (or WT-261108-K7Q2-A for one store)',
        },
        store: {
          type: 'string',
          description: 'Store name, when the order has several stores.',
        },
        message: {
          type: 'string',
          description: 'What the customer wants to say, in their words.',
        },
      },
      required: ['order_ref', 'message'],
      additionalProperties: false,
    },
  },
  {
    name: 'handover_to_human',
    description:
      'Pass the chat to a WakaTrade support person: complaints, returns, refunds, disputes, delivery problems, anything you cannot do with your tools, or when the customer asks for a person. After this you stop replying in this chat.',
    input_schema: {
      type: 'object',
      properties: {
        reason: {
          type: 'string',
          enum: [
            'customer_asked',
            'complaint',
            'return_or_refund',
            'delivery_problem',
            'payment_problem',
            'cannot_help',
            'other',
          ],
        },
        summary: {
          type: 'string',
          description:
            'One or two sentences for the support person, with any order reference.',
        },
      },
      required: ['reason', 'summary'],
      additionalProperties: false,
    },
  },
];

/**
 * The only things the assistant can do (PRD §7.4): every fact it tells the customer
 * comes from these results, and nothing here can create an order or a payment
 * without the customer's own tap on the confirmation buttons.
 */
@Injectable()
export class ShoppingTools {
  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly catalogue: CatalogueService,
    private readonly carts: CartService,
    private readonly checkout: CheckoutService,
    private readonly payments: PaymentsService,
    private readonly confirmation: CheckoutConfirmation,
    private readonly handovers: HandoverService,
    private readonly storeMessages: StoreMessagesService,
  ) {}

  private get web() {
    return this.config.get('WEB_URL', { infer: true });
  }

  /** Runs a tool. Refusals the customer should hear about come back as ToolError. */
  async run(s: Shopper, name: string, input: Input): Promise<unknown> {
    try {
      switch (name) {
        case 'search_products':
          return await this.search(input);
        case 'get_product':
          return await this.product(id(input, 'product_id'));
        case 'list_categories':
          return await this.catalogue.categories();
        case 'view_cart':
          return await this.cart(s);
        case 'add_to_cart':
          await this.carts.add(
            s.cartId,
            id(input, 'variant_id'),
            int(input, 'qty', 1, 20),
          );
          return await this.cart(s);
        case 'set_cart_quantity': {
          const variantId = id(input, 'variant_id');
          const qty = int(input, 'qty', 0, 20);
          if (qty === 0) await this.carts.remove(s.cartId, variantId);
          else await this.carts.setQty(s.cartId, variantId, qty);
          return await this.cart(s);
        }
        case 'accept_cart_changes':
          await this.carts.acceptChanges(s.cartId);
          return await this.cart(s);
        case 'clear_cart':
          await this.carts.clear(s.cartId);
          return await this.cart(s);
        case 'prepare_checkout':
          return await this.prepareCheckout(s, input);
        case 'my_orders':
          return await this.orders(s, input);
        case 'check_payment':
          return await this.checkPayment(s, input);
        case 'resend_payment_link':
          return await this.resendLink(s, input);
        case 'handover_to_human':
          return await this.handover(s, input);
        case 'message_store':
          return await this.messageStore(s, input);
        default:
          throw new ToolError(`Unknown tool ${name}`);
      }
    } catch (e) {
      if (e instanceof ToolError) throw e;
      // Service refusals (409 "Only 2 available", 404 …) are safe to explain; anything else is not.
      const message = clientMessage(e);
      if (message) throw new ToolError(message);
      throw e;
    }
  }

  async search(input: Input) {
    const sort = input.sort as Sort | undefined;
    if (sort !== undefined && !SORTS.includes(sort))
      throw new ToolError('Unknown sort');
    const category = str(input, 'category', { max: 60, optional: true });
    if (category && !SLUG.test(category))
      throw new ToolError('Unknown category');
    const query =
      typeof input.query === 'string' ? input.query.trim().slice(0, 100) : '';
    const page = int(input, 'page', 1, 50, 1);
    const result = await this.catalogue.list({
      q: query || undefined,
      category,
      sort,
      page,
      pageSize: SEARCH_PAGE,
      minPriceKobo: money(input, 'min_price_naira'),
      maxPriceKobo: money(input, 'max_price_naira'),
      inStock: input.in_stock_only === true,
      deliversTo: state(input, 'delivers_to_state', true),
    });
    return {
      total: result.total,
      page,
      has_more: page * SEARCH_PAGE < result.total,
      results: result.items.map((p) => ({
        product_id: p.id,
        name: p.name,
        from_price: naira(p.minPriceKobo),
        price_varies_by_option: p.hasPriceRange,
        in_stock: p.inStock,
        store: p.store.name,
        store_verified: p.store.verified,
        category: p.category?.name ?? null,
      })),
    };
  }

  async product(productId: string) {
    const p = await this.catalogue.product(productId);
    return {
      product_id: p.id,
      name: p.name,
      description: p.description.slice(0, 700),
      category: p.category?.name ?? null,
      link: `${this.web}/product/${p.id}`,
      image: p.images[0] ?? null,
      store: {
        name: p.store.name,
        slug: p.store.slug,
        city: p.store.city,
        verified: p.store.verified,
        pickup_address: p.store.pickupAddress,
      },
      variants: p.variants.map((v) => ({
        variant_id: v.id,
        option: optionLabel(v.name),
        price: naira(v.priceKobo),
        in_stock: v.stock > 0,
        available: Math.min(v.stock, 20),
      })),
      delivery: p.store.deliveryRates.map((r) => ({
        state: r.state,
        fee: naira(r.feeKobo),
        eta: r.etaText,
      })),
    };
  }

  async cart(s: Shopper) {
    const c = await this.carts.view(s.cartId);
    return {
      item_count: c.itemCount,
      subtotal: naira(c.subtotalKobo),
      has_problems: c.hasIssues,
      stores: c.groups.map((g) => ({
        store: g.store.name,
        store_slug: g.store.slug,
        items: g.items.map((i) => ({
          variant_id: i.variantId,
          name: i.productName,
          option: optionLabel(i.variantName),
          qty: i.qty,
          unit_price: naira(i.unitPriceKobo),
          line_total: naira(i.lineTotalKobo),
          problem: !i.issue
            ? null
            : i.issue.kind === 'price'
              ? `price changed from ${naira(i.issue.fromKobo)} to ${naira(i.issue.toKobo)}`
              : i.issue.kind === 'reduced'
                ? `only ${i.issue.available} available`
                : i.issue.kind === 'out_of_stock'
                  ? 'sold out'
                  : 'no longer available',
        })),
      })),
      web_cart: `${this.web}/cart`,
    };
  }

  private async prepareCheckout(s: Shopper, input: Input) {
    const st = state(input, 'state')!;
    const area = str(input, 'area', { min: 2, max: 80 })!;
    const line = str(input, 'address_line', { max: 200, optional: true });
    const instructions = str(input, 'instructions', {
      max: 200,
      optional: true,
    });
    const given = str(input, 'contact_name', {
      min: 2,
      max: 80,
      optional: true,
    });
    const method = input.payment_method;
    if (method !== 'CARD' && method !== 'TRANSFER' && method !== 'USSD')
      throw new ToolError('payment_method must be CARD, TRANSFER or USSD');
    const pickups = Array.isArray(input.pickup_from_stores)
      ? input.pickup_from_stores
      : [];
    if (
      pickups.length > 10 ||
      pickups.some((p) => typeof p !== 'string' || !SLUG.test(p))
    )
      throw new ToolError(
        'pickup_from_stores must be store slugs from view_cart',
      );

    const promoCode = str(input, 'promo_code', {
      max: 30,
      optional: true,
    });

    const contactName =
      given ?? (s.name !== 'WakaTrade customer' ? s.name : undefined);
    if (!contactName)
      throw new ToolError(
        'Ask the customer for the name to put on the order (contact_name)',
      );

    return this.confirmation.propose(s, {
      contactName,
      address: { state: st, area, line, instructions },
      pickupSlugs: pickups as string[],
      paymentMethod: method,
      promoCode,
    });
  }

  private async orders(s: Shopper, input: Input) {
    const ref = str(input, 'order_ref', {
      max: 20,
      optional: true,
    })?.toUpperCase();
    if (ref && !ORDER_REF.test(ref))
      throw new ToolError('Order references look like WT-261108-K7Q2');
    const orders = ref
      ? [await this.checkout.orderForCustomer(s.userId, ref)]
      : (await this.checkout.ordersForCustomer(s.userId)).slice(0, 5);
    return {
      orders: orders.map((o) => ({
        order_ref: o.ref,
        placed: o.createdAt,
        total: naira(o.totals.grandTotalKobo),
        status: orderStatusText(o),
        link: `${this.web}/orders/${o.ref}`,
      })),
    };
  }

  private async checkPayment(s: Shopper, input: Input) {
    const ref = this.ref(input);
    const r = await this.payments.verifyLatest(s.userId, ref);
    return {
      order_ref: ref,
      paid: r.paymentStatus === 'PAID',
      payment_status: r.paymentStatus,
      note:
        r.paymentStatus === 'PAID'
          ? 'Payment confirmed by the provider.'
          : 'Not confirmed yet. Transfers can take a few minutes; the customer will get a WhatsApp message here as soon as it is confirmed.',
    };
  }

  private async resendLink(s: Shopper, input: Input) {
    const ref = this.ref(input);
    const order = await this.checkout.orderForCustomer(s.userId, ref);
    const link = await this.payments.initialize(s.userId, ref);
    s.outbox.push(
      this.confirmation.paymentLinkMessage(
        ref,
        link.amountKobo,
        link.authorizationUrl,
        link.expiresAt,
      ),
    );
    return {
      order_ref: order.ref,
      sent: true,
      note: 'A new payment link is being sent below your reply. Older links for this order no longer matter.',
    };
  }

  private async handover(s: Shopper, input: Input) {
    const reason = str(input, 'reason', { max: 40 })!;
    const summary = str(input, 'summary', { min: 5, max: 500 })!;
    const h = await this.handovers.open({
      phone: s.phone,
      userId: s.userId,
      conversationId: s.conversationId,
      reason,
      summary,
    });
    return {
      handed_over: true,
      reply_hint: h.duringHours
        ? 'A support person will reply in this chat shortly.'
        : `Support is closed now; a person will reply ${h.nextOpenText}. The message is queued.`,
    };
  }

  private async messageStore(s: Shopper, input: Input) {
    const raw = str(input, 'order_ref', { max: 22 })!.toUpperCase();
    const message = str(input, 'message', { max: 1000 })!;
    let subRef = raw;
    if (!/-[A-Z]$/.test(raw)) {
      if (!ORDER_REF.test(raw))
        throw new ToolError('Order references look like WT-261108-K7Q2');
      const order = await this.checkout.orderForCustomer(s.userId, raw);
      const wanted = str(input, 'store', {
        max: 80,
        optional: true,
      })?.toLowerCase();
      const matches = wanted
        ? order.subOrders.filter((so) =>
            so.store.name.toLowerCase().includes(wanted),
          )
        : order.subOrders;
      if (matches.length !== 1)
        throw new ToolError(
          `Which store? This order has: ${order.subOrders.map((so) => so.store.name).join(', ')}`,
        );
      subRef = matches[0].ref;
    }
    const r = await this.storeMessages.customerSend(
      s.userId,
      subRef,
      message,
      'WHATSAPP',
    );
    return {
      sent: true,
      store: r.store,
      note: 'Tell the customer it was sent and that the store’s reply will arrive in this chat with a Reply button.',
    };
  }

  private ref(input: Input) {
    const ref = str(input, 'order_ref', { max: 20 })!.toUpperCase();
    if (!ORDER_REF.test(ref))
      throw new ToolError('Order references look like WT-261108-K7Q2');
    return ref;
  }
}
