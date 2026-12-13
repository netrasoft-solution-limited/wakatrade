import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  Prisma,
  type ActorType,
  type FulfilmentStatus,
  type LedgerEntry,
} from '@prisma/client';
import type { AuthUser } from '../auth/session.service';
import { storeFor } from '../auth/store-access';
import { kobo, naira } from '../common/money';
import { maskPhone } from '../common/phone';
import { OrderNotifier } from '../messaging/order-notifier.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  availableActions,
  checkTransition,
  customerRevealed,
  REJECT_REASON_LABELS,
  type MerchantAction,
  type RejectReason,
} from './transitions';

type Tx = Prisma.TransactionClient;

export const TABS = {
  action: ['PENDING_ACCEPTANCE'],
  active: ['ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP', 'DISPATCHED'],
  done: ['DELIVERED', 'COMPLETED', 'RETURN_REQUESTED', 'RETURNED', 'DISPUTED'],
  closed: ['REJECTED', 'CANCELLED'],
} satisfies Record<string, FulfilmentStatus[]>;
export type Tab = keyof typeof TABS;

const subOrderInclude = {
  order: {
    include: {
      // Only the parent events a merchant needs; other stores' events stay private.
      events: {
        where: { merchantOrderId: null, field: 'PAYMENT', toStatus: 'PAID' },
        orderBy: { seq: 'asc' },
      },
    },
  },
  merchant: {
    select: { id: true, slug: true, name: true, pickupAddress: true },
  },
  items: {
    orderBy: { productName: 'asc' },
    include: { variant: { select: { productId: true } } },
  },
  refunds: { orderBy: { createdAt: 'asc' } },
  ledgerEntries: true,
  events: { orderBy: { seq: 'asc' } },
} satisfies Prisma.MerchantOrderInclude;
type SubOrder = Prisma.MerchantOrderGetPayload<{
  include: typeof subOrderInclude;
}>;

/** Sub-orders reach a merchant only once paid: that's when acceptBy is set (PRD §10.2). */
const RELEASED = {
  acceptBy: { not: null },
} satisfies Prisma.MerchantOrderWhereInput;

export type ActInput = {
  reason?: RejectReason;
  note?: string;
  courier?: string;
  contact?: string;
  trackingRef?: string;
};

type Actor = { actorType: ActorType; actorId?: string };
type Notice = () => Promise<void>;

const sum = (xs: bigint[]) => xs.reduce((a, b) => a + b, 0n);
const itemsTotal = (mo: { items: { qty: number; unitPriceKobo: bigint }[] }) =>
  sum(mo.items.map((i) => i.unitPriceKobo * BigInt(i.qty)));

@Injectable()
export class FulfilmentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notify: OrderNotifier,
  ) {}

  async list(
    user: AuthUser,
    q: {
      store?: string;
      tab: Tab;
      /** Overrides `tab` with an exact set of fulfilment statuses. */
      statuses?: FulfilmentStatus[];
      /** Order ref or customer name. */
      q?: string;
      page: number;
      pageSize: number;
    },
  ) {
    const store = await storeFor(this.prisma, user, q.store);
    const base: Prisma.MerchantOrderWhereInput = {
      merchantId: store.id,
      ...RELEASED,
    };
    const statuses = q.statuses?.length ? q.statuses : TABS[q.tab];
    const where: Prisma.MerchantOrderWhereInput = {
      ...base,
      fulfilmentStatus: { in: statuses },
      ...(q.q
        ? {
            OR: [
              { ref: { contains: q.q.toUpperCase() } },
              {
                order: { contactName: { contains: q.q, mode: 'insensitive' } },
              },
            ],
          }
        : {}),
    };
    const urgent =
      statuses.length === 1 && statuses[0] === 'PENDING_ACCEPTANCE';
    const [groups, rows, total] = await Promise.all([
      this.prisma.merchantOrder.groupBy({
        by: ['fulfilmentStatus'],
        where: base,
        _count: true,
      }),
      this.prisma.merchantOrder.findMany({
        where,
        // Most urgent first while waiting for a decision; newest first otherwise.
        orderBy: urgent ? { acceptBy: 'asc' } : { createdAt: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: {
          order: true,
          items: {
            orderBy: { productName: 'asc' },
            select: {
              qty: true,
              unitPriceKobo: true,
              productName: true,
              variantName: true,
            },
          },
        },
      }),
      this.prisma.merchantOrder.count({ where }),
    ]);
    const counts = Object.fromEntries(
      (Object.keys(TABS) as Tab[]).map((t) => [
        t,
        groups
          .filter((g) =>
            (TABS[t] as FulfilmentStatus[]).includes(g.fulfilmentStatus),
          )
          .reduce((s, g) => s + g._count, 0),
      ]),
    ) as Record<Tab, number>;

    return {
      store,
      counts,
      statusCounts: Object.fromEntries(
        groups.map((g) => [g.fulfilmentStatus, g._count]),
      ),
      page: q.page,
      pageSize: q.pageSize,
      total,
      items: rows.map((mo) => ({
        ref: mo.ref,
        placedAt: mo.createdAt,
        paidAt: mo.order.paidAt,
        channel: mo.order.channel,
        method: mo.method,
        fulfilmentStatus: mo.fulfilmentStatus,
        deliveryStatus: mo.deliveryStatus,
        acceptBy: mo.acceptBy,
        customer: {
          name: mo.order.contactName,
          area: mo.order.addressArea,
          state: mo.order.addressState,
        },
        paymentStatus: mo.order.paymentStatus,
        items: mo.items.map((i) => ({
          productName: i.productName,
          variantName: i.variantName,
          qty: i.qty,
          unitPriceKobo: kobo(i.unitPriceKobo),
        })),
        units: mo.items.reduce((s, i) => s + i.qty, 0),
        totalKobo: kobo(itemsTotal(mo) + mo.deliveryFeeKobo - mo.discountKobo),
      })),
    };
  }

  /** A sub-order of one of the user's stores; 404 otherwise, so refs can't be probed. */
  private async visible(user: AuthUser, ref: string) {
    const mo = await this.prisma.merchantOrder.findFirst({
      where: {
        ref,
        ...RELEASED,
        merchant: { members: { some: { userId: user.id } } },
      },
      include: subOrderInclude,
    });
    if (!mo) throw new NotFoundException('Order not found');
    return mo;
  }

  async detail(user: AuthUser, ref: string) {
    return this.view(await this.visible(user, ref));
  }

  /** Merchant view of a sub-order. */
  view(mo: SubOrder, now = new Date()) {
    const o = mo.order;
    const revealed = customerRevealed(mo.fulfilmentStatus);
    const itemsKobo = itemsTotal(mo);
    const commission = sum(mo.items.map((i) => i.commissionKobo));
    const refund = mo.refunds[0];
    const acceptOpen = !!mo.acceptBy && mo.acceptBy > now;
    return {
      ref: mo.ref,
      orderRef: o.ref,
      store: { slug: mo.merchant.slug, name: mo.merchant.name },
      placedAt: mo.createdAt,
      paidAt: o.paidAt,
      channel: o.channel,
      method: mo.method,
      fulfilmentStatus: mo.fulfilmentStatus,
      deliveryStatus: mo.deliveryStatus,
      acceptBy: mo.acceptBy,
      acceptedAt: mo.acceptedAt,
      deliveredAt: mo.deliveredAt,
      closedAt: mo.closedAt,
      rejectReason: mo.rejectReason,
      rejectNote: mo.rejectNote,
      cancelReason: mo.cancelReason,
      // Least privilege (PRD §20): full contact details only while fulfilling.
      customer: {
        revealed,
        name: o.contactName,
        phone: revealed ? o.contactPhone : maskPhone(o.contactPhone),
        state: o.addressState,
        area: o.addressArea,
        addressLine:
          revealed && mo.method === 'DELIVERY' ? o.addressLine : null,
        instructions: revealed ? o.instructions : null,
      },
      pickupAddress: mo.method === 'PICKUP' ? mo.merchant.pickupAddress : null,
      etaText: mo.etaText,
      dispatch: mo.dispatchCourier
        ? {
            courier: mo.dispatchCourier,
            contact: mo.dispatchContact,
            trackingRef: mo.trackingRef,
          }
        : null,
      items: mo.items.map((i) => ({
        productName: i.productName,
        variantName: i.variantName,
        sku: i.sku,
        imageUrl: i.imageUrl,
        qty: i.qty,
        unitPriceKobo: kobo(i.unitPriceKobo),
        lineTotalKobo: kobo(i.unitPriceKobo * BigInt(i.qty)),
        commissionRateBps: i.commissionRateBps,
        commissionKobo: kobo(i.commissionKobo),
      })),
      // Merchants see their own commission and net (PRD §8.5); customers never do.
      totals: {
        itemsKobo: kobo(itemsKobo),
        deliveryFeeKobo: kobo(mo.deliveryFeeKobo),
        discountKobo: kobo(mo.discountKobo),
        totalKobo: kobo(itemsKobo + mo.deliveryFeeKobo - mo.discountKobo),
        commissionKobo: kobo(commission),
        // What the store earns: matches the ledger (sale net of its promotion, minus commission).
        netKobo: kobo(
          itemsKobo + mo.deliveryFeeKobo - mo.discountKobo - commission,
        ),
      },
      refund: refund
        ? { amountKobo: kobo(refund.amountKobo), status: refund.status }
        : null,
      actions: availableActions(mo, acceptOpen),
      history: [...o.events, ...mo.events]
        .sort((a, b) => a.seq - b.seq)
        .map((e) => ({
          at: e.createdAt,
          field: e.field,
          from: e.fromStatus,
          to: e.toStatus,
          actor:
            e.actorType === 'MERCHANT'
              ? 'merchant'
              : e.actorType === 'CUSTOMER'
                ? 'customer'
                : 'wakatrade',
          // Payment notes name provider references; merchants don't need them.
          note: e.field === 'PAYMENT' ? null : e.note,
        })),
    };
  }

  /** Applies one merchant action, validated against the transition table. Idempotent. */
  async act(
    user: AuthUser,
    ref: string,
    action: MerchantAction,
    input: ActInput,
  ) {
    const found = await this.visible(user, ref);
    const notices: Notice[] = [];
    const actor: Actor = { actorType: 'MERCHANT', actorId: user.id };

    await this.prisma.$transaction(async (tx) => {
      const mo = await this.lock(tx, found.orderId, found.id);
      const check = checkTransition(action, mo);
      if (!check.ok) {
        if (check.already) return;
        throw check.code === 'WRONG_METHOD'
          ? new UnprocessableEntityException({
              code: 'WRONG_METHOD',
              message:
                mo.method === 'PICKUP'
                  ? 'This is a pickup order.'
                  : 'This is a delivery order.',
            })
          : new ConflictException({
              code: 'INVALID_TRANSITION',
              message: `Can’t ${action.replace('_', ' ')} an order that is ${mo.fulfilmentStatus.toLowerCase().replace(/_/g, ' ')}.`,
              fulfilmentStatus: mo.fulfilmentStatus,
              deliveryStatus: mo.deliveryStatus,
            });
      }
      const now = new Date();
      if ((action === 'accept' || action === 'reject') && mo.acceptBy! <= now)
        throw new ConflictException({
          code: 'ACCEPT_WINDOW_CLOSED',
          message:
            'The time to respond to this order has ended; it is being cancelled automatically.',
        });

      const store = mo.merchant.name;
      switch (action) {
        case 'accept':
          await this.move(tx, mo, actor, {
            fulfilmentStatus: 'ACCEPTED',
            acceptedAt: now,
          });
          notices.push(() =>
            this.notify.customer(
              mo.orderId,
              `${store} accepted your order ${mo.ref}. ${mo.method === 'PICKUP' ? 'We’ll message you when it’s ready to collect.' : 'We’ll message you when it’s on the way.'}`,
            ),
          );
          break;

        case 'reject': {
          const reason = input.reason!;
          const note = input.note?.trim() || undefined;
          if (reason === 'other' && !note)
            throw new BadRequestException({
              code: 'NOTE_REQUIRED',
              message: 'Tell us why you are rejecting this order.',
            });
          const label = REJECT_REASON_LABELS[reason];
          const { refundKobo } = await this.close(tx, mo, {
            to: 'REJECTED',
            reason,
            note,
            actor,
            // The merchant says the stock isn't really there: don't put it back on sale.
            restock: reason !== 'out_of_stock',
            eventNote: note ? `${label}: ${note}` : label,
          });
          notices.push(() =>
            this.notify.customer(
              mo.orderId,
              `Sorry, ${store} can’t fulfil ${mo.ref} (${label.toLowerCase()}).${refundKobo ? ` A refund of ${naira(refundKobo)} to your original payment method has been started; we’ll message you when it’s sent.` : ''}`,
            ),
          );
          break;
        }

        case 'prepare':
          await this.move(tx, mo, actor, { fulfilmentStatus: 'PREPARING' });
          break;

        case 'ready':
          await this.move(tx, mo, actor, {
            fulfilmentStatus: 'READY_FOR_PICKUP',
          });
          notices.push(() =>
            this.notify.customer(
              mo.orderId,
              `Your order ${mo.ref} from ${store} is ready to collect${mo.merchant.pickupAddress ? ` at ${mo.merchant.pickupAddress}` : ''}. Show this order number when you collect.`,
            ),
          );
          break;

        case 'dispatch': {
          const courier = input.courier?.trim();
          if (!courier)
            throw new BadRequestException({
              code: 'COURIER_REQUIRED',
              message: 'Say who is delivering the order.',
            });
          const contact = input.contact?.trim() || null;
          const trackingRef = input.trackingRef?.trim() || null;
          await this.move(
            tx,
            mo,
            actor,
            {
              fulfilmentStatus: 'DISPATCHED',
              deliveryStatus: 'IN_TRANSIT',
              dispatchCourier: courier,
              dispatchContact: contact,
              trackingRef,
            },
            `With ${courier}${trackingRef ? ` · tracking ${trackingRef}` : ''}`,
          );
          notices.push(() =>
            this.notify.customer(
              mo.orderId,
              `Your order ${mo.ref} from ${store} is on the way with ${courier}${trackingRef ? ` (tracking ${trackingRef})` : ''}.${contact ? ` Delivery contact: ${contact}.` : ''}`,
            ),
          );
          break;
        }

        case 'deliver':
          await this.move(
            tx,
            mo,
            actor,
            {
              fulfilmentStatus: 'DELIVERED',
              deliveryStatus: 'DELIVERED',
              deliveredAt: now,
            },
            input.note?.trim() || undefined,
          );
          notices.push(() =>
            this.notify.customer(
              mo.orderId,
              mo.method === 'PICKUP'
                ? `You collected order ${mo.ref} from ${store}. Thank you for shopping on WakaTrade!`
                : `Order ${mo.ref} from ${store} has been delivered. If anything is wrong, reply here and we’ll help.`,
            ),
          );
          break;

        case 'failed_attempt':
          await this.move(
            tx,
            mo,
            actor,
            { deliveryStatus: 'FAILED_ATTEMPT' },
            input.note?.trim() || undefined,
          );
          notices.push(() =>
            this.notify.customer(
              mo.orderId,
              `${store} tried to deliver order ${mo.ref} but couldn’t complete it. They’ll contact you to arrange another attempt.`,
            ),
          );
          break;

        case 'retry_delivery':
          await this.move(tx, mo, actor, {
            deliveryStatus: 'OUT_FOR_DELIVERY',
          });
          notices.push(() =>
            this.notify.customer(
              mo.orderId,
              `Order ${mo.ref} from ${store} is out for delivery again.`,
            ),
          );
          break;
      }
    });

    for (const n of notices) await n();
    return this.detail(user, ref);
  }

  /**
   * Cancels a sub-order the merchant didn't accept in time (PRD §8.4). Called by
   * the deadline sweep; re-checks under lock so a last-second accept wins.
   * Returns the sub-order ref if it was cancelled.
   */
  async cancelForTimeout(id: string, now = new Date()): Promise<string | null> {
    const notices: Notice[] = [];
    const ref = await this.prisma.$transaction(async (tx) => {
      const head = await tx.merchantOrder.findUniqueOrThrow({
        where: { id },
        select: { orderId: true },
      });
      const mo = await this.lock(tx, head.orderId, id);
      if (
        mo.fulfilmentStatus !== 'PENDING_ACCEPTANCE' ||
        !mo.acceptBy ||
        mo.acceptBy > now
      )
        return null;
      const { refundKobo } = await this.close(tx, mo, {
        to: 'CANCELLED',
        reason: 'merchant_timeout',
        actor: { actorType: 'SYSTEM' },
        restock: true,
        eventNote: 'Not accepted in time — cancelled automatically',
      });
      notices.push(
        () =>
          this.notify.customer(
            mo.orderId,
            `${mo.merchant.name} didn’t confirm ${mo.ref} in time, so we’ve cancelled it.${refundKobo ? ` A refund of ${naira(refundKobo)} to your original payment method has been started; we’ll message you when it’s sent.` : ''}`,
          ),
        () =>
          this.notify.merchant(
            mo.merchantId,
            `Order ${mo.ref} was cancelled because it wasn’t accepted in time. The customer is being refunded. Missed orders count towards your store’s performance.`,
            {
              kind: 'order_cancelled',
              title: `${mo.ref} cancelled: not accepted in time`,
              link: `/merchant/orders/${mo.ref}`,
            },
          ),
      );
      return mo.ref;
    });
    for (const n of notices) await n();
    return ref;
  }

  /**
   * The customer cancels their part of a paid order from one store, while that
   * store hasn't accepted it yet: full refund, stock back on sale, no commission.
   */
  async cancelByCustomer(customerId: string, subRef: string) {
    const notices: Notice[] = [];
    const head = await this.prisma.merchantOrder.findUnique({
      where: { ref: subRef },
      select: {
        id: true,
        orderId: true,
        order: { select: { customerId: true } },
      },
    });
    if (!head || head.order.customerId !== customerId)
      throw new NotFoundException('Order not found');
    await this.prisma.$transaction(async (tx) => {
      const mo = await this.lock(tx, head.orderId, head.id);
      const order = await tx.order.findUniqueOrThrow({
        where: { id: mo.orderId },
      });
      if (mo.fulfilmentStatus !== 'PENDING_ACCEPTANCE' || !order.paidAt)
        throw new ConflictException({
          code: 'CANNOT_CANCEL',
          message:
            mo.fulfilmentStatus === 'PENDING_ACCEPTANCE'
              ? 'This order isn’t paid yet, so there’s nothing to cancel; it lapses if you don’t pay.'
              : 'The seller has already accepted this order, so it can’t be cancelled here. Use “Get help with this order” instead.',
        });
      const { refundKobo } = await this.close(tx, mo, {
        to: 'CANCELLED',
        reason: 'customer_cancelled',
        actor: { actorType: 'CUSTOMER', actorId: customerId },
        restock: true,
        eventNote: 'Cancelled by the customer before the store accepted it',
      });
      notices.push(
        () =>
          this.notify.customer(
            mo.orderId,
            `You cancelled ${mo.ref} from ${mo.merchant.name}.${refundKobo ? ` A refund of ${naira(refundKobo)} to your original payment method has been started; we’ll message you when it’s sent.` : ''}`,
          ),
        () =>
          this.notify.merchant(
            mo.merchantId,
            `The customer cancelled order ${mo.ref} before you accepted it. Nothing to do; they’re being refunded.`,
            {
              kind: 'order_cancelled',
              title: `${mo.ref} cancelled by the customer`,
              link: `/merchant/orders/${mo.ref}`,
            },
          ),
      );
    });
    for (const n of notices) await n();
  }

  /** Locks the parent order, then the sub-order (always in that order, like payments do). */
  private async lock(tx: Tx, orderId: string, id: string) {
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId}::uuid FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM "MerchantOrder" WHERE id = ${id}::uuid FOR UPDATE`;
    return tx.merchantOrder.findUniqueOrThrow({
      where: { id },
      include: subOrderInclude,
    });
  }

  /** Updates statuses and records one event per field that changed (PRD §10.2). */
  private async move(
    tx: Tx,
    mo: SubOrder,
    actor: Actor,
    data: Prisma.MerchantOrderUpdateInput & {
      fulfilmentStatus?: FulfilmentStatus;
      deliveryStatus?: SubOrder['deliveryStatus'];
    },
    note?: string,
  ) {
    await tx.merchantOrder.update({ where: { id: mo.id }, data });
    const events: Prisma.OrderEventCreateManyInput[] = [];
    if (data.fulfilmentStatus && data.fulfilmentStatus !== mo.fulfilmentStatus)
      events.push({
        orderId: mo.orderId,
        merchantOrderId: mo.id,
        field: 'FULFILMENT',
        fromStatus: mo.fulfilmentStatus,
        toStatus: data.fulfilmentStatus,
        ...actor,
        note,
      });
    if (data.deliveryStatus && data.deliveryStatus !== mo.deliveryStatus)
      events.push({
        orderId: mo.orderId,
        merchantOrderId: mo.id,
        field: 'DELIVERY',
        fromStatus: mo.deliveryStatus,
        toStatus: data.deliveryStatus,
        ...actor,
        // Don't repeat the note on both events of one action.
        note: events.length ? undefined : note,
      });
    await tx.orderEvent.createMany({ data: events });
  }

  /**
   * Closes a paid sub-order that won't be fulfilled — rejected or timed out —
   * in the caller's transaction (PRD §10.5): releases its stock, reverses its
   * ledger entries with new entries, and records the refund it is owed. Other
   * sub-orders of the same order are untouched.
   */
  private async close(
    tx: Tx,
    mo: SubOrder,
    c: {
      to: 'REJECTED' | 'CANCELLED';
      reason: string;
      note?: string;
      actor: Actor;
      restock: boolean;
      eventNote: string;
    },
  ): Promise<{ refundKobo: bigint | null }> {
    const now = new Date();
    await tx.merchantOrder.update({
      where: { id: mo.id },
      data: {
        fulfilmentStatus: c.to,
        closedAt: now,
        ...(c.to === 'REJECTED'
          ? { rejectReason: c.reason, rejectNote: c.note ?? null }
          : { cancelReason: c.reason }),
      },
    });
    await tx.orderEvent.create({
      data: {
        orderId: mo.orderId,
        merchantOrderId: mo.id,
        field: 'FULFILMENT',
        fromStatus: mo.fulfilmentStatus,
        toStatus: c.to,
        ...c.actor,
        note: c.eventNote,
      },
    });

    // Stock: the payment made these holds permanent; release this store's share.
    const released = await tx.stockReservation.updateMany({
      where: {
        orderId: mo.orderId,
        variantId: { in: mo.items.map((i) => i.variantId) },
        status: { in: ['HELD', 'COMMITTED'] },
      },
      data: { status: 'RELEASED' },
    });
    if (released.count && c.restock) {
      for (const i of mo.items)
        await tx.variant.update({
          where: { id: i.variantId },
          data: { stock: { increment: i.qty } },
        });
      await tx.inventoryMovement.createMany({
        data: mo.items.map((i) => ({
          variantId: i.variantId,
          delta: i.qty,
          reason: 'RESERVATION_RELEASE' as const,
          refType: 'MerchantOrder',
          refId: mo.id,
          actorUserId: c.actor.actorId,
        })),
      });
    }

    // Ledger: never edit the sale; post entries that cancel it out (PRD §11.3).
    const original = mo.ledgerEntries.filter(
      (e) =>
        (e.type === 'SALE' || e.type === 'COMMISSION') &&
        e.status !== 'REVERSED',
    );
    const total = (t: LedgerEntry['type']) =>
      sum(original.filter((e) => e.type === t).map((e) => e.amountKobo));
    const sale = total('SALE');
    const commission = total('COMMISSION'); // negative
    if (original.length) {
      // If the sale was already paid out, the reversal must come off the next payout.
      const settled = original.some((e) => e.status === 'PAID_OUT');
      await tx.ledgerEntry.updateMany({
        where: {
          id: { in: original.map((e) => e.id) },
          status: { in: ['PENDING', 'READY'] },
        },
        data: { status: 'REVERSED' },
      });
      await tx.ledgerEntry.createMany({
        data: [
          {
            merchantId: mo.merchantId,
            merchantOrderId: mo.id,
            type: 'REFUND',
            amountKobo: -sale,
            status: settled ? 'PENDING' : 'REVERSED',
            description: `Refund to customer · ${mo.ref}`,
          },
          {
            merchantId: mo.merchantId,
            merchantOrderId: mo.id,
            type: 'COMMISSION_REVERSAL',
            amountKobo: -commission,
            status: settled ? 'PENDING' : 'REVERSED',
            description: `Commission returned · ${mo.ref}`,
          },
        ],
      });

      const byProduct = new Map<string, number>();
      for (const i of mo.items)
        byProduct.set(
          i.variant.productId,
          (byProduct.get(i.variant.productId) ?? 0) + i.qty,
        );
      for (const [productId, qty] of byProduct)
        await tx.product.updateMany({
          where: { id: productId, soldCount: { gte: qty } },
          data: { soldCount: { decrement: qty } },
        });
    }

    // Refund (PRD §10.5): items − discount share + delivery fee (never dispatched here).
    if (!['PAID', 'PARTIALLY_REFUNDED'].includes(mo.order.paymentStatus))
      return { refundKobo: null };
    const payment = await tx.payment.findFirst({
      where: { orderId: mo.orderId, status: 'SUCCEEDED' },
      orderBy: { confirmedAt: 'asc' },
    });
    const amount = itemsTotal(mo) + mo.deliveryFeeKobo - mo.discountKobo;
    if (!payment || amount <= 0n) return { refundKobo: null };
    const reason = c.to === 'REJECTED' ? 'merchant_rejected' : c.reason;
    await tx.refund.create({
      data: {
        orderId: mo.orderId,
        merchantOrderId: mo.id,
        paymentId: payment.id,
        amountKobo: amount,
        reason,
      },
    });
    await tx.orderEvent.create({
      data: {
        orderId: mo.orderId,
        merchantOrderId: mo.id,
        field: 'PAYMENT',
        fromStatus: mo.order.paymentStatus,
        toStatus: 'REFUND_PENDING',
        actorType: 'SYSTEM',
        note: `Refund of ${naira(amount)} for ${mo.ref} recorded (${reason})`,
      },
    });
    return { refundKobo: amount };
  }
}
