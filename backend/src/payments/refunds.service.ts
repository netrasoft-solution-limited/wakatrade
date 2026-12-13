import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Prisma, Refund } from '@prisma/client';
import { naira } from '../common/money';
import { OrderNotifier } from '../messaging/order-notifier.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  PAYMENT_PROVIDER,
  ProviderError,
  type PaymentProvider,
  type RefundResult,
} from './provider';

type Tx = Prisma.TransactionClient;

export const MAX_ATTEMPTS = 5;
/** Minutes to wait after the nth refused attempt: 1, 2, 4, 8… */
const backoffMinutes = (attempts: number) => 2 ** Math.max(0, attempts - 1);

export type SendOutcome =
  | 'skipped'
  | 'processing'
  | 'succeeded'
  | 'retry_later'
  | 'failed'
  | 'needs_review';

const REASON_TEXT: Record<string, string> = {
  merchant_rejected: 'the store couldn’t fulfil it',
  merchant_timeout: 'the store didn’t confirm it in time',
  late_payment_no_stock:
    'your payment arrived after the items were no longer available',
  duplicate_payment: 'you were charged twice',
  customer_cancelled: 'you cancelled it before the store accepted it',
};

/**
 * Sends recorded refunds to the provider and reconciles them (PRD §10.5, §13).
 *
 * Never refunds twice: a refund is claimed with a conditional update before it
 * is sent; a provider refusal is retried with backoff, but an unanswered request
 * (which may have gone through) goes to NEEDS_REVIEW for a person to check. A
 * refund is marked done only after the provider confirms it server-to-server.
 */
@Injectable()
export class RefundsService {
  private readonly logger = new Logger(RefundsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notify: OrderNotifier,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
  ) {}

  /** Sends one pending refund if it is due. */
  async send(id: string, now = new Date()): Promise<SendOutcome> {
    const claimed = await this.prisma.refund.updateMany({
      where: { id, status: 'PENDING', notBefore: { lte: now } },
      data: { status: 'PROCESSING', attempts: { increment: 1 } },
    });
    if (!claimed.count) return 'skipped';
    const refund = await this.prisma.refund.findUniqueOrThrow({
      where: { id },
      include: { payment: true, order: true, merchantOrder: true },
    });

    // Belt and braces: everything refunded against a payment must fit inside it.
    const committed = await this.prisma.refund.aggregate({
      where: {
        paymentId: refund.paymentId,
        status: { in: ['PROCESSING', 'SUCCEEDED', 'NEEDS_REVIEW'] },
      },
      _sum: { amountKobo: true },
    });
    if (
      refund.payment.status !== 'SUCCEEDED' ||
      (committed._sum.amountKobo ?? 0n) > refund.payment.amountKobo
    )
      return this.review(
        refund,
        'Refunds would exceed the payment, or the payment is not confirmed',
      );

    let result: RefundResult;
    try {
      result = await this.provider.refund({
        reference: refund.payment.reference,
        amountKobo: refund.amountKobo,
        customerNote: `Refund for ${refund.merchantOrder?.ref ?? refund.order.ref}`,
        merchantNote: `${refund.reason} · refund ${refund.id}`,
      });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (e instanceof ProviderError && e.rejected) {
        if (refund.attempts >= MAX_ATTEMPTS) {
          await this.fail(
            refund,
            `Refused ${refund.attempts} times: ${message}`,
          );
          return 'failed';
        }
        await this.prisma.refund.update({
          where: { id },
          data: {
            status: 'PENDING',
            lastError: message.slice(0, 500),
            notBefore: new Date(
              now.getTime() + backoffMinutes(refund.attempts) * 60_000,
            ),
          },
        });
        return 'retry_later';
      }
      return this.review(
        refund,
        `No clear answer from the provider (${message}). Check the provider dashboard for this refund before retrying.`,
      );
    }

    await this.prisma.refund.update({
      where: { id },
      data: {
        providerRef: result.providerRef,
        lastError: null,
        checkedAt: now,
      },
    });
    await this.event(
      this.prisma,
      refund,
      'REFUND_PROCESSING',
      `Refund of ${naira(refund.amountKobo)} sent to ${this.provider.name}`,
    );
    if (result.status === 'pending') return 'processing';
    return (await this.apply(id, result)) ?? 'processing';
  }

  /** Asks the provider about a refund that is processing and applies the answer. */
  async reconcile(id: string, now = new Date()) {
    const refund = await this.prisma.refund.findUniqueOrThrow({
      where: { id },
    });
    if (refund.status !== 'PROCESSING' || !refund.providerRef) return null;
    const result = await this.provider.fetchRefund(refund.providerRef);
    await this.prisma.refund.update({
      where: { id },
      data: { checkedAt: now },
    });
    if (result.status === 'pending') return 'processing' as const;
    return this.apply(id, result);
  }

  /** A provider refund webhook arrived for a payment: re-check its processing refunds. */
  async onProviderUpdate(paymentReference: string) {
    const refunds = await this.prisma.refund.findMany({
      where: {
        payment: { reference: paymentReference },
        status: 'PROCESSING',
        providerRef: { not: null },
      },
      select: { id: true },
    });
    const outcomes = [];
    for (const r of refunds) outcomes.push(await this.reconcile(r.id));
    return outcomes.length ? outcomes.join(',') : 'no_processing_refund';
  }

  private async apply(
    id: string,
    result: RefundResult,
  ): Promise<SendOutcome | null> {
    const refund = await this.prisma.refund.findUniqueOrThrow({
      where: { id },
    });
    if (result.status === 'failed') {
      await this.fail(refund, 'Provider reported the refund failed');
      return 'failed';
    }
    if (result.amountKobo !== refund.amountKobo)
      return this.review(
        refund,
        `Provider reports ${result.amountKobo} kobo refunded; expected ${refund.amountKobo}`,
      );

    const applied = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${refund.orderId}::uuid FOR UPDATE`;
      const done = await tx.refund.updateMany({
        where: { id, status: 'PROCESSING' },
        data: { status: 'SUCCEEDED', completedAt: new Date() },
      });
      if (!done.count) return false;
      await this.event(
        tx,
        refund,
        'REFUND_SUCCEEDED',
        `Refund of ${naira(refund.amountKobo)} confirmed by ${this.provider.name}`,
      );
      await this.updatePaymentStatus(tx, refund.orderId);
      return true;
    });
    if (!applied) return null;
    await this.notify.customer(
      refund.orderId,
      `Your refund of ${naira(refund.amountKobo)} has been sent to your original payment method because ${REASON_TEXT[refund.reason] ?? 'part of your order was cancelled'}. Banks can take a few working days to show it.`,
    );
    return 'succeeded';
  }

  /**
   * Payment status reflects completed refunds only (PRD §10.2). A refunded
   * duplicate charge doesn't change the order: it was never part of its total.
   */
  private async updatePaymentStatus(tx: Tx, orderId: string) {
    const order = await tx.order.findUniqueOrThrow({ where: { id: orderId } });
    if (
      !['PAID', 'PARTIALLY_REFUNDED', 'LATE_PAYMENT_REVIEW'].includes(
        order.paymentStatus,
      )
    )
      return;
    const refunded = await tx.refund.aggregate({
      where: {
        orderId,
        status: 'SUCCEEDED',
        reason: { not: 'duplicate_payment' },
      },
      _sum: { amountKobo: true },
    });
    const total = refunded._sum.amountKobo ?? 0n;
    if (total === 0n) return;
    const next =
      total >= order.grandTotalKobo ? 'REFUNDED' : 'PARTIALLY_REFUNDED';
    if (next === order.paymentStatus) return;
    await tx.order.update({
      where: { id: orderId },
      data: { paymentStatus: next },
    });
    await tx.orderEvent.create({
      data: {
        orderId,
        field: 'PAYMENT',
        fromStatus: order.paymentStatus,
        toStatus: next,
        actorType: 'SYSTEM',
        note: `${naira(total)} of ${naira(order.grandTotalKobo)} refunded`,
      },
    });
  }

  private async review(refund: Refund, why: string): Promise<'needs_review'> {
    await this.prisma.refund.update({
      where: { id: refund.id },
      data: { status: 'NEEDS_REVIEW', lastError: why.slice(0, 500) },
    });
    await this.event(this.prisma, refund, 'REFUND_NEEDS_REVIEW', why);
    this.logger.error(`Refund ${refund.id} needs review: ${why}`);
    return 'needs_review';
  }

  private async fail(refund: Refund, why: string) {
    await this.prisma.refund.update({
      where: { id: refund.id },
      data: { status: 'FAILED', lastError: why.slice(0, 500) },
    });
    await this.event(this.prisma, refund, 'REFUND_FAILED', why);
    this.logger.error(`Refund ${refund.id} failed: ${why}`);
    await this.notify.customer(
      refund.orderId,
      `We couldn’t send your refund of ${naira(refund.amountKobo)} automatically. Our team has been alerted and will sort it out; you don’t need to do anything.`,
    );
  }

  private event(
    db: Tx | PrismaService,
    refund: Pick<Refund, 'orderId' | 'merchantOrderId'>,
    to: string,
    note: string,
  ) {
    return db.orderEvent.create({
      data: {
        orderId: refund.orderId,
        merchantOrderId: refund.merchantOrderId,
        field: 'PAYMENT',
        toStatus: to,
        actorType: 'SYSTEM',
        note,
      },
    });
  }
}
