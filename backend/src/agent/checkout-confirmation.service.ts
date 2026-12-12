import { HttpException, Injectable, Logger } from '@nestjs/common';
import type { PaymentMethod } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { CartService } from '../cart/cart.service';
import { CheckoutService } from '../checkout/checkout.service';
import type { MethodChoice } from '../checkout/checkout.plan';
import { naira } from '../common/money';
import {
  MessagingService,
  type OutboundWhatsApp,
} from '../messaging/messaging.service';
import { PaymentsService } from '../payments/payments.service';
import { RedisService } from '../redis/redis.service';
import { lagosTime, optionLabel } from './wording';

/** How long a summary can be confirmed. After that the customer asks for a fresh one. */
const PROPOSAL_TTL_S = 20 * 60;
export const CONFIRM_PREFIX = 'agent:confirm:';
export const CANCEL_PREFIX = 'agent:cancel:';

type Proposal = {
  userId: string;
  phone: string;
  contactName: string;
  address: {
    state: string;
    area: string;
    line?: string;
    instructions?: string;
  };
  methods: MethodChoice;
  paymentMethod: PaymentMethod;
  expectedTotalKobo: number;
  promoCode?: string;
  /** variant:qty:price for every line, so any cart change invalidates the summary. */
  fingerprint: string;
};

const proposalKey = (id: string) => `agent:proposal:${id}`;
const latestKey = (userId: string) => `agent:proposal-latest:${userId}`;
const doneKey = (id: string) => `agent:proposal-done:${id}`;

type Quote = Awaited<ReturnType<CheckoutService['quote']>>;

const fingerprintOf = (q: Quote) =>
  q.groups
    .flatMap((g) =>
      g.items.map((i) => `${i.variantId}:${i.qty}:${i.unitPriceKobo}`),
    )
    .sort()
    .join('|');

const METHOD_LABEL: Record<PaymentMethod, string> = {
  CARD: 'card',
  TRANSFER: 'bank transfer',
  USSD: 'USSD',
};

/**
 * Explicit confirmation before any order or payment (PRD §7.4, §7.6). The summary
 * and its buttons are written by this code from the server's own quote, never by
 * the model; only the customer's tap on "Confirm & pay" places the order, and the
 * order is placed with the exact total they were shown.
 */
@Injectable()
export class CheckoutConfirmation {
  private readonly logger = new Logger(CheckoutConfirmation.name);

  constructor(
    private readonly redis: RedisService,
    private readonly checkout: CheckoutService,
    private readonly carts: CartService,
    private readonly payments: PaymentsService,
    private readonly messaging: MessagingService,
  ) {}

  /** Quotes the cart; if it can be ordered, queues the summary with Confirm/Cancel buttons. */
  async propose(
    s: {
      userId: string;
      phone: string;
      cartId: string;
      outbox: OutboundWhatsApp[];
    },
    input: {
      contactName: string;
      address: Proposal['address'];
      pickupSlugs: string[];
      paymentMethod: PaymentMethod;
      promoCode?: string;
    },
  ) {
    const methods: MethodChoice = Object.fromEntries(
      input.pickupSlugs.map((slug) => [slug, 'PICKUP' as const]),
    );
    const q = await this.checkout.quote(
      s.cartId,
      input.address.state,
      methods,
      input.promoCode,
      s.userId,
    );
    if (!q.groups.length)
      return { ready: false, problems: ['The cart is empty.'] };
    if (input.promoCode && q.promo && !q.promo.applied)
      return {
        ready: false,
        problems: [
          `${q.promo.message} Tell the customer, and ask whether to continue without the code.`,
        ],
      };
    if (q.cartChanged)
      return {
        ready: false,
        problems: [
          'Some cart items changed (price, stock or availability). Call view_cart and agree the changes with the customer first.',
        ],
      };
    if (!q.canPlaceOrder) return { ready: false, problems: q.problems };
    // Pickup only when the customer chose it, never as a silent substitute for delivery.
    const unasked = q.groups.filter(
      (g) => g.method === 'PICKUP' && !input.pickupSlugs.includes(g.store.slug),
    );
    if (unasked.length)
      return {
        ready: false,
        problems: unasked.map(
          (g) =>
            `${g.store.name} (store_slug ${g.store.slug}) doesn’t deliver to ${input.address.state}. It offers free pickup at ${g.options.pickup?.address}. Ask whether the customer wants pickup (pickup_from_stores) or to remove those items.`,
        ),
      };
    if (q.groups.some((g) => g.method === 'DELIVERY') && !input.address.line)
      return {
        ready: false,
        problems: ['A street address (address_line) is needed for delivery.'],
      };

    const id = randomUUID();
    const proposal: Proposal = {
      userId: s.userId,
      phone: s.phone,
      contactName: input.contactName,
      address: input.address,
      methods: Object.fromEntries(
        q.groups.map((g) => [g.store.slug, g.method ?? undefined]),
      ),
      paymentMethod: input.paymentMethod,
      promoCode: input.promoCode,
      expectedTotalKobo: q.grandTotalKobo,
      fingerprint: fingerprintOf(q),
    };
    await this.redis.client
      .multi()
      .set(proposalKey(id), JSON.stringify(proposal), 'EX', PROPOSAL_TTL_S)
      .set(latestKey(s.userId), id, 'EX', PROPOSAL_TTL_S)
      .exec();

    const summary = this.summaryText(q, proposal);
    s.outbox.push({
      kind: 'buttons',
      text: summary,
      buttons: [
        { id: `${CONFIRM_PREFIX}${id}`, title: 'Confirm & pay' },
        { id: `${CANCEL_PREFIX}${id}`, title: 'Cancel' },
      ],
    });
    return {
      ready: true,
      total: naira(q.grandTotalKobo),
      note: 'The order summary with "Confirm & pay" and "Cancel" buttons is sent right after your reply. Keep your reply to one short line; do not repeat the totals. Nothing is ordered until the customer taps Confirm & pay.',
    };
  }

  private summaryText(q: Quote, p: Proposal) {
    const lines: string[] = ['*Your order*'];
    for (const g of q.groups) {
      lines.push('', `*${g.store.name}*`);
      for (const i of g.items)
        lines.push(
          `• ${i.qty} × ${i.productName}${optionLabel(i.variantName) ? ` (${i.variantName})` : ''} — ${naira(i.unitPriceKobo * i.qty)}`,
        );
      lines.push(
        g.method === 'PICKUP'
          ? `Pickup at ${g.options.pickup?.address ?? 'the store'} — free`
          : `Delivery — ${naira(g.deliveryFeeKobo)}${g.options.delivery?.etaText ? ` (${g.options.delivery.etaText})` : ''}`,
      );
      if (g.promotion && g.discountKobo > 0)
        lines.push(
          `Promotion (${g.promotion.code ?? g.promotion.name}) — −${naira(g.discountKobo)}`,
        );
    }
    const addr = [p.address.line, p.address.area, p.address.state]
      .filter(Boolean)
      .join(', ');
    lines.push(
      '',
      `*Total: ${naira(q.grandTotalKobo)}*`,
      `Deliver to: ${p.contactName}, ${addr}`,
      `Pay by ${METHOD_LABEL[p.paymentMethod]} on Paystack's secure page.`,
      '',
      'Tap *Confirm & pay* to place the order.',
    );
    return lines.join('\n');
  }

  paymentLinkMessage(
    ref: string,
    amountKobo: number,
    url: string,
    expiresAt: Date | string,
  ): OutboundWhatsApp {
    return {
      kind: 'text',
      text: `Order *${ref}* is reserved for you. Pay *${naira(amountKobo)}* here:\n${url}\n\nThe link works until ${lagosTime(expiresAt)}. I’ll message you here as soon as Paystack confirms the payment.`,
    };
  }

  /**
   * The customer tapped a button. Returns a note for the assistant's history
   * (what happened, in plain words); every reply to the customer is sent here.
   */
  async handleButton(phone: string, buttonId: string): Promise<string | null> {
    const confirm = buttonId.startsWith(CONFIRM_PREFIX);
    if (!confirm && !buttonId.startsWith(CANCEL_PREFIX)) return null;
    const id = buttonId.slice(
      confirm ? CONFIRM_PREFIX.length : CANCEL_PREFIX.length,
    );
    const say = (text: string) =>
      this.messaging.sendWhatsApp(phone, { kind: 'text', text });

    const already = await this.redis.client.get(doneKey(id));
    if (already) {
      await say(
        `That order (${already}) was already placed. Ask me for the payment link if you need it again.`,
      );
      return `Customer tapped Confirm again on a summary that was already ordered as ${already}.`;
    }

    const raw = await this.redis.client.get(proposalKey(id));
    const p = raw ? (JSON.parse(raw) as Proposal) : null;
    if (!p || p.phone !== phone) {
      await say(
        'That order summary has expired. Tell me when you’re ready and I’ll send a fresh one.',
      );
      return 'Customer tapped an expired order summary; nothing was ordered.';
    }
    if ((await this.redis.client.get(latestKey(p.userId))) !== id) {
      await say(
        'That summary is out of date — please use the newest one I sent.',
      );
      return 'Customer tapped an older order summary; nothing was ordered.';
    }

    if (!confirm) {
      await this.redis.client.del(proposalKey(id), latestKey(p.userId));
      await say('Okay, I haven’t placed the order. Your cart is still saved.');
      return 'Customer tapped Cancel on the order summary; nothing was ordered and the cart is unchanged.';
    }

    // Only one tap can place the order: claim the proposal atomically.
    const claimed = await this.redis.client.getdel(proposalKey(id));
    if (!claimed) {
      await say('That order is already being placed — one moment.');
      return 'Duplicate Confirm tap while the order was being placed.';
    }

    const cartId = await this.cartIdFor(p.userId);
    const q = await this.checkout.quote(
      cartId,
      p.address.state,
      p.methods,
      p.promoCode,
      p.userId,
    );
    if (
      fingerprintOf(q) !== p.fingerprint ||
      q.grandTotalKobo !== p.expectedTotalKobo ||
      !q.canPlaceOrder
    ) {
      await say(
        'Your cart or a price changed since I sent that summary, so I haven’t placed the order. Say *checkout* and I’ll send an updated one.',
      );
      return 'Customer confirmed, but the cart or prices had changed since the summary; nothing was ordered. Offer a fresh summary.';
    }

    let order: Awaited<ReturnType<CheckoutService['placeOrder']>>['order'];
    try {
      ({ order } = await this.checkout.placeOrder(p.userId, cartId, {
        idempotencyKey: id,
        contactName: p.contactName,
        address: p.address,
        methods: p.methods,
        paymentMethod: p.paymentMethod,
        promoCode: p.promoCode,
        whatsappUpdates: true,
        expectedTotalKobo: p.expectedTotalKobo,
        channel: 'WHATSAPP',
      }));
    } catch (e) {
      const message = clientMessage(e);
      if (!message)
        this.logger.error(`Placing WhatsApp order failed: ${String(e)}`);
      await say(
        message
          ? `I couldn’t place the order: ${message}`
          : 'Something went wrong placing your order, and nothing was charged. Please try again in a minute.',
      );
      return `Customer confirmed, but the order could not be placed: ${message ?? 'internal error'}. Nothing was charged.`;
    }
    await this.redis.client.set(doneKey(id), order.ref, 'EX', 24 * 3600);
    await this.redis.client.del(latestKey(p.userId));

    try {
      const link = await this.payments.initialize(p.userId, order.ref);
      await this.messaging.sendWhatsApp(
        phone,
        this.paymentLinkMessage(
          order.ref,
          link.amountKobo,
          link.authorizationUrl,
          link.expiresAt,
        ),
      );
      return `Customer tapped Confirm & pay. Order ${order.ref} was placed for ${naira(order.totals.grandTotalKobo)} and a payment link was sent. It is NOT paid yet; the customer gets a WhatsApp message when Paystack confirms.`;
    } catch (e) {
      this.logger.error(`Payment link for ${order.ref} failed: ${String(e)}`);
      await say(
        `Order *${order.ref}* is reserved for you, but I couldn’t create the payment link just now. Say *pay link* in a minute and I’ll try again.`,
      );
      return `Order ${order.ref} was placed but the payment link failed; offer resend_payment_link. It is NOT paid.`;
    }
  }

  private async cartIdFor(userId: string) {
    // Same cart as the website: the customer's own (PRD §6.4).
    return (await this.carts.resolve({ userId, guestToken: null }, true))
      .cartId;
  }
}

/** The message of a 4xx refusal (safe to show the customer); null for anything else. */
export function clientMessage(e: unknown): string | null {
  if (!(e instanceof HttpException) || e.getStatus() >= 500) return null;
  const b = e.getResponse();
  return typeof b === 'object' && b && 'message' in b
    ? String(b.message)
    : e.message;
}
