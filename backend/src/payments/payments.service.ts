import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import type { Env } from '../config/env';
import { randomToken } from '../common/crypto';
import { kobo, naira } from '../common/money';
import { RateLimiter } from '../common/rate-limit';
import { NotificationsService } from '../messaging/notifications.service';
import { OrderNotifier } from '../messaging/order-notifier.service';
import { PrismaService } from '../prisma/prisma.service';
import { PAYMENT_PROVIDER, type PaymentProvider } from './provider';
import { PayoutsService } from './payouts.service';
import { RefundsService } from './refunds.service';

type Tx = Prisma.TransactionClient;

export type ConfirmOutcome =
  | 'paid'
  | 'paid_late'
  | 'late_review'
  | 'already_processed'
  | 'duplicate_payment'
  | 'amount_mismatch'
  | 'not_successful';

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    private readonly notify: OrderNotifier,
    private readonly limiter: RateLimiter,
    private readonly refunds: RefundsService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    private readonly notifications: NotificationsService,
    private readonly payouts: PayoutsService,
  ) {}

  get providerName() {
    return this.provider.name;
  }

  /** Starts a payment attempt for the customer's own unpaid order. */
  async initialize(userId: string, ref: string) {
    const order = await this.prisma.order.findUnique({
      where: { ref },
      include: { customer: true },
    });
    if (!order || order.customerId !== userId)
      throw new NotFoundException('Order not found');
    if (order.paymentStatus === 'PAID')
      throw new ConflictException({
        code: 'ALREADY_PAID',
        message: 'This order is already paid.',
      });
    if (
      order.paymentStatus !== 'AWAITING_PAYMENT' ||
      order.holdUntil <= new Date()
    ) {
      throw new ConflictException({
        code: 'PAYMENT_WINDOW_CLOSED',
        message:
          'The time to pay for this order has ended. Please order again.',
      });
    }
    await this.limiter.hit(
      `pay:init:${order.id}`,
      10,
      3600,
      'Too many payment attempts for this order.',
    );

    const reference = `WTP-${randomToken(12)}`;
    const email =
      order.customer?.email ??
      `${order.contactPhone.replace(/^\+/, '')}@${this.config.get('PAYMENT_EMAIL_DOMAIN', { infer: true })}`;
    const payment = await this.prisma.payment.create({
      data: {
        orderId: order.id,
        provider: this.provider.name,
        reference,
        amountKobo: order.grandTotalKobo,
      },
    });
    const { authorizationUrl } = await this.provider.initialize({
      reference,
      amountKobo: payment.amountKobo,
      email,
      method: order.paymentMethod,
      callbackUrl: `${this.config.get('WEB_URL', { infer: true })}/orders/${order.ref}`,
      metadata: { orderRef: order.ref },
    });
    return {
      reference,
      authorizationUrl,
      amountKobo: kobo(payment.amountKobo),
      expiresAt: order.holdUntil,
    };
  }

  /**
   * Customer came back from the payment page. The redirect proves nothing, so we
   * ask the provider directly (PRD §11.2) and confirm only if it says success.
   */
  async verifyLatest(userId: string, ref: string) {
    const order = await this.prisma.order.findUnique({
      where: { ref },
      include: {
        payments: {
          where: { status: 'INITIATED' },
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
    });
    if (!order || order.customerId !== userId)
      throw new NotFoundException('Order not found');
    const pending = order.payments[0];
    if (pending) await this.confirmIfVerified(pending.reference);
    const fresh = await this.prisma.order.findUniqueOrThrow({
      where: { id: order.id },
    });
    return { paymentStatus: fresh.paymentStatus, paidAt: fresh.paidAt };
  }

  /** Webhook entry point: signature check, record once, then verify and apply. */
  async handleWebhook(
    providerName: string,
    rawBody: Buffer | undefined,
    headers: Record<string, string | string[] | undefined>,
    body: unknown,
  ) {
    if (providerName !== this.provider.name) throw new NotFoundException();
    if (!rawBody || !this.provider.verifySignature(rawBody, headers))
      throw new UnauthorizedException('Invalid signature');

    const event = this.provider.parseWebhook(body);
    let stored: { id: string };
    try {
      stored = await this.prisma.paymentWebhookEvent.create({
        data: {
          provider: this.provider.name,
          eventId: event.eventId,
          payload: body as Prisma.InputJsonValue,
        },
      });
    } catch (e) {
      if (!(
        e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002'
      ))
        throw e;
      // Seen before: skip if it was processed; reprocess if the earlier attempt failed.
      const earlier = await this.prisma.paymentWebhookEvent.findUniqueOrThrow({
        where: {
          provider_eventId: {
            provider: this.provider.name,
            eventId: event.eventId,
          },
        },
      });
      if (earlier.processedAt) return { duplicate: true };
      stored = earlier;
    }

    let outcome: string = 'ignored';
    let error: string | undefined;
    try {
      if (event.reference && event.type === 'charge.success')
        outcome = await this.confirmIfVerified(event.reference);
      else if (event.reference && event.type === 'charge.failed')
        outcome = await this.markFailed(event.reference);
      else if (event.reference && event.type === 'refund.update')
        outcome = await this.refunds.onProviderUpdate(event.reference);
      else if (event.reference && event.type === 'transfer.update')
        outcome = await this.payouts.onProviderUpdate(event.reference);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
      this.logger.error(`Webhook ${event.eventId} failed: ${error}`);
    }
    await this.prisma.paymentWebhookEvent.update({
      where: { id: stored.id },
      data: {
        processedAt: error ? null : new Date(),
        error: error?.slice(0, 500),
      },
    });
    if (error)
      throw new ConflictException(
        'Webhook could not be processed; it will be retried',
      );
    return { duplicate: false, outcome };
  }

  private async markFailed(reference: string) {
    const payment = await this.prisma.payment.findUnique({
      where: { reference },
    });
    if (!payment) return 'unknown_payment';
    // Ask the provider rather than trusting the event.
    const result = await this.provider.verify(reference);
    if (result.status !== 'failed') return 'not_failed';
    await this.prisma.payment.updateMany({
      where: { id: payment.id, status: 'INITIATED' },
      data: { status: 'FAILED' },
    });
    return 'failed';
  }

  /** Verifies with the provider, then applies the payment exactly once. */
  async confirmIfVerified(
    reference: string,
  ): Promise<ConfirmOutcome | 'unknown_payment'> {
    const payment = await this.prisma.payment.findUnique({
      where: { reference },
    });
    if (!payment) return 'unknown_payment';
    if (payment.status === 'SUCCEEDED') return 'already_processed';

    const result = await this.provider.verify(reference);
    if (result.status !== 'success') return 'not_successful';
    if (result.amountKobo !== payment.amountKobo || result.currency !== 'NGN') {
      await this.prisma.orderEvent.create({
        data: {
          orderId: payment.orderId,
          field: 'PAYMENT',
          toStatus: 'RECONCILIATION_EXCEPTION',
          actorType: 'SYSTEM',
          note: `Amount mismatch on ${reference}: expected ${payment.amountKobo} kobo, provider reported ${result.amountKobo} ${result.currency}`,
        },
      });
      this.logger.error(`Amount mismatch on payment ${reference}`);
      return 'amount_mismatch';
    }

    const outcome = await this.prisma.$transaction((tx) =>
      this.applySuccessfulPayment(tx, payment.id, result.paidAt ?? new Date()),
    );
    if (outcome === 'paid' || outcome === 'paid_late')
      await this.notifyPaid(payment.orderId);
    return outcome;
  }

  private async applySuccessfulPayment(
    tx: Tx,
    paymentId: string,
    paidAt: Date,
  ): Promise<ConfirmOutcome> {
    const payment = await tx.payment.findUniqueOrThrow({
      where: { id: paymentId },
    });
    // Serialise everything that touches this order.
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${payment.orderId}::uuid FOR UPDATE`;

    const claimed = await tx.payment.updateMany({
      where: { id: paymentId, status: { in: ['INITIATED', 'FAILED'] } },
      data: { status: 'SUCCEEDED', confirmedAt: new Date() },
    });
    if (claimed.count === 0) return 'already_processed';

    const order = await tx.order.findUniqueOrThrow({
      where: { id: payment.orderId },
      include: {
        merchantOrders: { include: { items: { include: { variant: true } } } },
      },
    });

    if (order.paymentStatus === 'PAID') {
      // A second successful attempt for an already-paid order: money must go back.
      await this.event(
        tx,
        order.id,
        'PAID',
        'PAID',
        `Duplicate payment ${payment.reference} received — refund required`,
      );
      await tx.refund.create({
        data: {
          orderId: order.id,
          paymentId: payment.id,
          amountKobo: payment.amountKobo,
          reason: 'duplicate_payment',
        },
      });
      this.logger.warn(
        `Duplicate payment ${payment.reference} on ${order.ref}`,
      );
      return 'duplicate_payment';
    }

    let late = false;
    if (order.paymentStatus === 'AWAITING_PAYMENT') {
      await tx.stockReservation.updateMany({
        where: { orderId: order.id, status: 'HELD' },
        data: { status: 'COMMITTED' },
      });
    } else if (order.paymentStatus === 'PAYMENT_FAILED') {
      // Late payment (PRD §10.3): try to re-reserve everything; otherwise send to review.
      late = true;
      const items = order.merchantOrders.flatMap((m) => m.items);
      const taken: { variantId: string; qty: number }[] = [];
      let ok = true;
      for (const i of items) {
        const { count } = await tx.variant.updateMany({
          where: { id: i.variantId, archivedAt: null, stock: { gte: i.qty } },
          data: { stock: { decrement: i.qty } },
        });
        if (count === 0) {
          ok = false;
          break;
        }
        taken.push({ variantId: i.variantId, qty: i.qty });
      }
      if (!ok) {
        for (const t of taken)
          await tx.variant.update({
            where: { id: t.variantId },
            data: { stock: { increment: t.qty } },
          });
        await tx.order.update({
          where: { id: order.id },
          data: { paymentStatus: 'LATE_PAYMENT_REVIEW', paidAt },
        });
        await this.event(
          tx,
          order.id,
          'PAYMENT_FAILED',
          'LATE_PAYMENT_REVIEW',
          'Payment arrived after the hold expired and stock is no longer available — refund unless support resolves',
        );
        // Recorded now so it can't be forgotten (PRD §10.3); support may still resolve it first.
        await tx.refund.create({
          data: {
            orderId: order.id,
            paymentId: payment.id,
            amountKobo: payment.amountKobo,
            reason: 'late_payment_no_stock',
            notBefore: new Date(
              Date.now() +
                this.config.get('LATE_REFUND_DELAY_MINUTES', { infer: true }) *
                  60_000,
            ),
          },
        });
        return 'late_review';
      }
      await tx.stockReservation.createMany({
        data: items.map((i) => ({
          variantId: i.variantId,
          orderId: order.id,
          qty: i.qty,
          status: 'COMMITTED' as const,
          expiresAt: new Date(),
        })),
      });
      await tx.inventoryMovement.createMany({
        data: items.map((i) => ({
          variantId: i.variantId,
          delta: -i.qty,
          reason: 'RESERVATION' as const,
          refType: 'Order',
          refId: order.id,
        })),
      });
      await tx.merchantOrder.updateMany({
        where: {
          orderId: order.id,
          fulfilmentStatus: 'CANCELLED',
          cancelReason: 'payment_not_received',
        },
        data: { fulfilmentStatus: 'PENDING_ACCEPTANCE', cancelReason: null },
      });
    } else {
      await this.event(
        tx,
        order.id,
        order.paymentStatus,
        order.paymentStatus,
        `Payment ${payment.reference} received in state ${order.paymentStatus} — needs review`,
      );
      return 'late_review';
    }

    const acceptBy = new Date(
      Date.now() +
        this.config.get('ACCEPT_WINDOW_HOURS', { infer: true }) * 3_600_000,
    );
    await tx.order.update({
      where: { id: order.id },
      data: { paymentStatus: 'PAID', paidAt },
    });
    await this.event(
      tx,
      order.id,
      order.paymentStatus,
      'PAID',
      late
        ? `Late payment ${payment.reference} accepted; stock re-reserved`
        : `Payment ${payment.reference} confirmed by ${payment.provider}`,
    );

    for (const mo of order.merchantOrders) {
      await tx.merchantOrder.update({
        where: { id: mo.id },
        data: { acceptBy },
      });
      await tx.orderEvent.create({
        data: {
          orderId: order.id,
          merchantOrderId: mo.id,
          field: 'FULFILMENT',
          toStatus: 'PENDING_ACCEPTANCE',
          actorType: 'SYSTEM',
          note: 'Paid; waiting for the merchant to accept',
        },
      });

      // Ledger (PRD §11.3): merchant earns items + their delivery fee, minus commission.
      const itemsKobo = mo.items.reduce(
        (s, i) => s + i.unitPriceKobo * BigInt(i.qty),
        0n,
      );
      const commission = mo.items.reduce((s, i) => s + i.commissionKobo, 0n);
      const units = mo.items.reduce((s, i) => s + i.qty, 0);
      await tx.ledgerEntry.createMany({
        data: [
          {
            merchantId: mo.merchantId,
            merchantOrderId: mo.id,
            type: 'SALE',
            // What the customer paid this store: items + delivery − the store's promotion.
            amountKobo: itemsKobo + mo.deliveryFeeKobo - mo.discountKobo,
            description: `Sale · ${units} ${units === 1 ? 'item' : 'items'}${mo.deliveryFeeKobo > 0n ? ' + delivery' : ''}${mo.discountKobo > 0n ? ` − ${naira(mo.discountKobo)} promotion` : ''} · ${mo.ref}`,
          },
          {
            merchantId: mo.merchantId,
            merchantOrderId: mo.id,
            type: 'COMMISSION',
            amountKobo: -commission,
            description: `WakaTrade commission · ${mo.ref}`,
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
        await tx.product.update({
          where: { id: productId },
          data: { soldCount: { increment: qty } },
        });
    }
    return late ? 'paid_late' : 'paid';
  }

  private event(
    tx: Tx,
    orderId: string,
    from: string,
    to: string,
    note: string,
  ) {
    return tx.orderEvent.create({
      data: {
        orderId,
        field: 'PAYMENT',
        fromStatus: from,
        toStatus: to,
        actorType: 'PROVIDER',
        note,
      },
    });
  }

  /** After a sale: tell the store about items now at or below their low-stock level (once a day each). */
  private async lowStockAlerts(merchantId: string, variantIds: string[]) {
    const low = await this.prisma.variant.findMany({
      where: {
        id: { in: variantIds },
        archivedAt: null,
        product: { status: 'PUBLISHED' },
      },
      include: {
        product: { select: { id: true, name: true, lowStockAt: true } },
      },
    });
    for (const v of low.filter((x) => x.stock <= x.product.lowStockAt)) {
      const label = `${v.product.name}${v.name && v.name !== 'Default' ? ` (${v.name})` : ''}`;
      await this.notifications.toStore(
        merchantId,
        {
          kind: 'low_stock',
          title: v.stock === 0 ? `Sold out: ${label}` : `Running low: ${label}`,
          body:
            v.stock === 0
              ? `${label} has sold out. Restock it so customers can keep buying.`
              : `Only ${v.stock} left of ${label}. Restock soon to avoid missing sales.`,
          link: `/merchant/products/${v.product.id}/edit`,
        },
        { dedupeHours: 24 },
      );
    }
  }

  /** New-order alerts to each store, and a receipt to the customer (PRD §8.4, §15). */
  private async notifyPaid(orderId: string) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        merchantOrders: {
          include: {
            merchant: true,
            items: {
              select: { qty: true, unitPriceKobo: true, variantId: true },
            },
          },
        },
      },
    });
    if (!order) return;
    const hours = this.config.get('ACCEPT_WINDOW_HOURS', { infer: true });
    for (const mo of order.merchantOrders) {
      const units = mo.items.reduce((s, i) => s + i.qty, 0);
      const total =
        mo.items.reduce((s, i) => s + i.unitPriceKobo * BigInt(i.qty), 0n) +
        mo.deliveryFeeKobo -
        mo.discountKobo;
      await this.notify.merchant(
        mo.merchantId,
        `New paid order ${mo.ref}: ${units} ${units === 1 ? 'item' : 'items'}, ${naira(total)} (${mo.method === 'PICKUP' ? 'pickup' : `delivery to ${order.addressArea}, ${order.addressState}`}). Accept or reject it in Seller Centre within ${hours} ${hours === 1 ? 'hour' : 'hours'}.`,
        {
          kind: 'order_new',
          title: `New order ${mo.ref} · ${naira(total)}`,
          link: `/merchant/orders/${mo.ref}`,
        },
      );
      await this.lowStockAlerts(
        mo.merchantId,
        mo.items.map((i) => i.variantId),
      );
    }
    const sellers = order.merchantOrders.map((m) => m.merchant.name).join(', ');
    await this.notify.customer(
      order.id,
      `Payment of ${naira(order.grandTotalKobo)} received for order ${order.ref}. ✅ We’ve told ${sellers}; you’ll get an update when they confirm.`,
    );
  }
}
