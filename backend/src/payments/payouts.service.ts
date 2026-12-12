import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Payout } from '@prisma/client';
import type { AuthUser } from '../auth/session.service';
import type { Env } from '../config/env';
import { naira } from '../common/money';
import { orderRef } from '../common/refs';
import { OrderNotifier } from '../messaging/order-notifier.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import {
  PAYMENT_PROVIDER,
  ProviderError,
  type PaymentProvider,
  type TransferResult,
} from './provider';

/** A sale becomes payable this long after delivery (time to report a problem). */
export const PAYABLE_AFTER_DAYS = 3;
/** Smaller balances wait for the next week (transfer fees, noise). */
export const MIN_PAYOUT_KOBO = 100_000n; // ₦1,000
/** Weekly run: Mondays from 08:00 Lagos time. */
const RUN_DAY = 1;
const RUN_HOUR = 8;
const SWEEP_EVERY_MS = 60 * 60_000;
/** Sent transfers older than this are checked with Paystack if no webhook came. */
const CHECK_AFTER_MS = 15 * 60_000;
const PAYOUT_LOCK = 7_340_003;

const LAGOS_MS = 3_600_000;
/** Midnight (Lagos) on the Monday of the week containing `now`. */
export function runDate(now: Date) {
  const lagos = new Date(now.getTime() + LAGOS_MS);
  const daysSinceMonday = (lagos.getUTCDay() + 6) % 7;
  const monday = Date.UTC(
    lagos.getUTCFullYear(),
    lagos.getUTCMonth(),
    lagos.getUTCDate() - daysSinceMonday,
  );
  return new Date(monday - LAGOS_MS);
}
const last4 = (n: string) => `••••${n.slice(-4)}`;

export type SkippedStore = {
  store: string;
  amountKobo: bigint;
  reason: string;
};

/**
 * Seller payouts (PRD §11.3, owner's decisions): sales become payable 3 days
 * after delivery; each week WakaTrade prepares one payout per store; an admin
 * approves; Paystack Transfers sends it. Only Paystack's own answer marks a
 * payout paid. A failed or reversed payout returns the money to the store's
 * payable balance for the next run.
 */
@Injectable()
export class PayoutsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PayoutsService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly config: ConfigService<Env, true>,
    private readonly notify: OrderNotifier,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
  ) {}

  onModuleInit() {
    if (!this.config.get('BACKGROUND_JOBS', { infer: true })) return;
    this.timer = setInterval(() => {
      this.sweep().catch((e: unknown) =>
        this.logger.error(`Payout sweep failed: ${String(e)}`),
      );
    }, SWEEP_EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  /** Hourly: release payable money, check transfers in flight, and prepare the weekly run. */
  async sweep(now = new Date()) {
    const released = await this.releasePayable(now);
    const checked = await this.checkInFlight(now);
    let prepared: Awaited<ReturnType<PayoutsService['prepare']>> | null = null;
    const lagos = new Date(now.getTime() + LAGOS_MS);
    if (lagos.getUTCDay() === RUN_DAY && lagos.getUTCHours() >= RUN_HOUR) {
      const day = runDate(now).toISOString().slice(0, 10);
      // Once per week, however many servers run the sweep.
      if (
        await this.redis.client.set(
          `payout-run:${day}`,
          '1',
          'EX',
          8 * 86_400,
          'NX',
        )
      )
        prepared = await this.prepare(null, now);
    }
    return { released, checked, prepared };
  }

  /**
   * Step 1. Sales and commission become payable 3 days after their sub-order
   * was delivered (not while disputed or being returned). Corrections (refunds
   * after a payout, commission returned, adjustments) count straight away.
   */
  async releasePayable(now = new Date()) {
    const cutoff = new Date(now.getTime() - PAYABLE_AFTER_DAYS * 86_400_000);
    return this.prisma.$executeRaw`
      UPDATE "LedgerEntry" e SET status = 'READY'
      WHERE e.status = 'PENDING' AND e."payoutId" IS NULL
        AND (
          e.type IN ('REFUND', 'COMMISSION_REVERSAL', 'ADJUSTMENT')
          OR EXISTS (
            SELECT 1 FROM "MerchantOrder" mo
            WHERE mo.id = e."merchantOrderId"
              AND mo."fulfilmentStatus" IN ('DELIVERED', 'COMPLETED')
              AND mo."deliveredAt" <= ${cutoff}
          )
        )`;
  }

  /**
   * Step 2. One payout per store from its payable balance, waiting for an
   * admin's approval. Stores are skipped (money carries over) when suspended,
   * without a verified bank account, below the minimum, or with a payout
   * already waiting.
   */
  async prepare(admin: AuthUser | null, now = new Date()) {
    await this.releasePayable(now);
    const scheduledFor = runDate(now);
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${PAYOUT_LOCK})`;
      const balances = await tx.$queryRaw<
        { merchantId: string; total: bigint }[]
      >`
        SELECT "merchantId", SUM("amountKobo")::bigint AS total
        FROM "LedgerEntry"
        WHERE status = 'READY' AND "payoutId" IS NULL
        GROUP BY "merchantId"`;
      const created: { ref: string; store: string; amountKobo: bigint }[] = [];
      const skipped: SkippedStore[] = [];
      for (const b of balances) {
        const m = await tx.merchant.findUniqueOrThrow({
          where: { id: b.merchantId },
        });
        const open = await tx.payout.count({
          where: {
            merchantId: m.id,
            status: { in: ['SCHEDULED', 'PROCESSING'] },
          },
        });
        const reason =
          b.total <= 0n
            ? 'Nothing owed (refunds outweigh sales)'
            : m.status !== 'APPROVED'
              ? `Store is ${m.status.toLowerCase()}`
              : !m.payoutVerifiedAt ||
                  !m.payoutAccountNumber ||
                  !m.payoutBankCode ||
                  !m.payoutAccountName
                ? 'No verified payout bank account'
                : open
                  ? 'A payout is already waiting or being sent'
                  : b.total < MIN_PAYOUT_KOBO
                    ? `Below the ${naira(MIN_PAYOUT_KOBO)} minimum`
                    : null;
        if (reason) {
          skipped.push({ store: m.name, amountKobo: b.total, reason });
          continue;
        }
        const payout = await tx.payout.create({
          data: {
            ref: orderRef(now, 'PO', 8),
            merchantId: m.id,
            amountKobo: b.total,
            scheduledFor,
            bankName: m.payoutBankName ?? m.payoutBankCode!,
            accountNumber: m.payoutAccountNumber!,
            accountName: m.payoutAccountName!,
          },
        });
        await tx.ledgerEntry.updateMany({
          where: { merchantId: m.id, status: 'READY', payoutId: null },
          data: { payoutId: payout.id },
        });
        // The amount is exactly what was linked, even if entries arrived meanwhile.
        const linked = await tx.ledgerEntry.aggregate({
          where: { payoutId: payout.id },
          _sum: { amountKobo: true },
        });
        const amount = linked._sum.amountKobo ?? 0n;
        if (amount !== b.total)
          await tx.payout.update({
            where: { id: payout.id },
            data: { amountKobo: amount },
          });
        created.push({ ref: payout.ref, store: m.name, amountKobo: amount });
      }
      if (admin || created.length)
        await tx.auditLog.create({
          data: {
            actorId: admin?.id ?? null,
            actorRole: admin ? 'ADMIN' : 'SYSTEM',
            action: 'payouts.prepared',
            targetType: 'PayoutRun',
            targetId: scheduledFor.toISOString().slice(0, 10),
            data: {
              scheduledFor: scheduledFor.toISOString(),
              created: created.length,
              totalKobo: created
                .reduce((t, c) => t + c.amountKobo, 0n)
                .toString(),
              skipped: skipped.length,
            },
          },
        });
      return { scheduledFor, created, skipped };
    });
  }

  /** Step 3. An admin approves; each payout is sent to Paystack. */
  async approve(admin: AuthUser, ids: string[], note?: string) {
    const results: { ref: string; status: string; note: string | null }[] = [];
    for (const id of ids) {
      const claimed = await this.prisma.$transaction(async (tx) => {
        const { count } = await tx.payout.updateMany({
          where: { id, status: 'SCHEDULED' },
          data: {
            status: 'PROCESSING',
            approvedAt: new Date(),
            approvedById: admin.id,
          },
        });
        if (!count) return null;
        await tx.auditLog.create({
          data: {
            actorId: admin.id,
            actorRole: 'ADMIN',
            action: 'payout.approved',
            targetType: 'Payout',
            targetId: id,
            data: note ? { note } : undefined,
          },
        });
        return tx.payout.findUniqueOrThrow({ where: { id } });
      });
      if (!claimed) {
        const p = await this.prisma.payout.findUnique({ where: { id } });
        results.push({
          ref: p?.ref ?? id,
          status: p?.status ?? 'NOT_FOUND',
          note: 'Not waiting for approval',
        });
        continue;
      }
      const after = await this.send(claimed);
      results.push({ ref: after.ref, status: after.status, note: after.note });
    }
    return results;
  }

  /** Holds a prepared payout back; its money returns to the store's balance. */
  async cancel(admin: AuthUser, id: string, note: string) {
    const done = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.payout.updateMany({
        where: { id, status: 'SCHEDULED' },
        data: { status: 'CANCELLED', note },
      });
      if (!count) return false;
      await tx.ledgerEntry.updateMany({
        where: { payoutId: id },
        data: { payoutId: null },
      });
      await tx.auditLog.create({
        data: {
          actorId: admin.id,
          actorRole: 'ADMIN',
          action: 'payout.cancelled',
          targetType: 'Payout',
          targetId: id,
          data: { note },
        },
      });
      return true;
    });
    if (!done) {
      if (!(await this.prisma.payout.findUnique({ where: { id } })))
        throw new NotFoundException('Payout not found');
      throw new ConflictException(
        'Only payouts waiting for approval can be held back.',
      );
    }
    return this.prisma.payout.findUniqueOrThrow({ where: { id } });
  }

  /** Sends one approved payout. Never throws: the outcome is recorded on the payout. */
  private async send(p: Payout): Promise<Payout> {
    const m = await this.prisma.merchant.findUniqueOrThrow({
      where: { id: p.merchantId },
    });
    if (m.payoutAccountNumber !== p.accountNumber || !m.payoutBankCode)
      return this.fail(
        p,
        'The store’s bank account changed after this payout was prepared. Prepare it again.',
      );
    let recipient = m.payoutRecipientCode;
    try {
      if (!recipient) {
        recipient = (
          await this.provider.createRecipient({
            name: p.accountName,
            accountNumber: p.accountNumber,
            bankCode: m.payoutBankCode,
          })
        ).recipientCode;
        await this.prisma.merchant.updateMany({
          where: { id: m.id, payoutAccountNumber: p.accountNumber },
          data: { payoutRecipientCode: recipient },
        });
      }
      const r = await this.provider.transfer({
        reference: p.ref.toLowerCase(),
        amountKobo: p.amountKobo,
        recipientCode: recipient,
        reason: `WakaTrade payout ${p.ref}`,
      });
      await this.prisma.payout.update({
        where: { id: p.id },
        data: { sentAt: new Date(), transferCode: r.transferCode },
      });
      return this.apply(p.id, r);
    } catch (e) {
      if (e instanceof ProviderError && e.rejected)
        return this.fail(p, `Paystack refused the transfer: ${e.message}`);
      // No clear answer: it may have gone through. Leave it in flight; the
      // sweep asks Paystack, and nothing is resent automatically.
      this.logger.error(
        `Payout ${p.ref} sent without a clear answer: ${String(e)}`,
      );
      return this.prisma.payout.update({
        where: { id: p.id },
        data: {
          sentAt: new Date(),
          note: 'No clear answer from Paystack yet; checking automatically.',
        },
      });
    }
  }

  /** Webhook prompt: ask Paystack for the transfer's real state, then act on it. */
  async onProviderUpdate(reference: string) {
    const p = await this.prisma.payout.findUnique({
      where: { ref: reference.toUpperCase() },
    });
    if (!p) return 'unknown_payout';
    const r = await this.provider.verifyTransfer(p.ref.toLowerCase());
    const after = await this.apply(p.id, r);
    return `payout_${after.status.toLowerCase()}`;
  }

  /** Transfers in flight without a webhook: check with Paystack. */
  async checkInFlight(now = new Date()) {
    const due = await this.prisma.payout.findMany({
      where: {
        status: 'PROCESSING',
        sentAt: { lte: new Date(now.getTime() - CHECK_AFTER_MS) },
      },
      take: 50,
    });
    let changed = 0;
    for (const p of due) {
      try {
        const after = await this.apply(
          p.id,
          await this.provider.verifyTransfer(p.ref.toLowerCase()),
        );
        if (after.status !== 'PROCESSING') changed++;
      } catch (e) {
        if (e instanceof ProviderError && e.rejected) {
          // Paystack has no such transfer: it was never created, so nothing was sent.
          await this.fail(
            p,
            'Paystack has no record of this transfer, so nothing was sent. Prepare it again.',
          );
          changed++;
        } else this.logger.warn(`Payout ${p.ref} check failed: ${String(e)}`);
      }
    }
    return changed;
  }

  /** Records Paystack's answer. Safe to call repeatedly with the same answer. */
  private async apply(id: string, r: TransferResult): Promise<Payout> {
    const p = await this.prisma.payout.findUniqueOrThrow({ where: { id } });
    if (r.status === 'success' && p.status === 'PROCESSING')
      return this.paid(p);
    if (r.status === 'failed' && p.status === 'PROCESSING')
      return this.fail(
        p,
        `Paystack couldn’t complete the transfer${r.reason ? `: ${r.reason}` : ''}.`,
      );
    if (r.status === 'otp' && p.status === 'PROCESSING')
      return this.fail(
        p,
        'Paystack is asking for an OTP. Turn off “Confirm transfers with OTP” in your Paystack settings so WakaTrade can send payouts.',
      );
    if (
      r.status === 'reversed' &&
      (p.status === 'PAID' || p.status === 'PROCESSING')
    )
      return this.reversed(p);
    return p;
  }

  private async paid(p: Payout) {
    const done = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.payout.updateMany({
        where: { id: p.id, status: 'PROCESSING' },
        data: { status: 'PAID', paidAt: new Date(), note: null },
      });
      if (!count) return false;
      await tx.ledgerEntry.updateMany({
        where: { payoutId: p.id },
        data: { status: 'PAID_OUT' },
      });
      await tx.ledgerEntry.create({
        data: {
          merchantId: p.merchantId,
          payoutId: p.id,
          type: 'PAYOUT',
          amountKobo: -p.amountKobo,
          status: 'PAID_OUT',
          description: `Payout ${p.ref} to ${p.bankName} ${last4(p.accountNumber)}`,
        },
      });
      return true;
    });
    if (done)
      await this.notify.merchant(
        p.merchantId,
        `💸 WakaTrade sent you ${naira(p.amountKobo)} (payout ${p.ref}) to ${p.bankName} ${last4(p.accountNumber)}. It usually shows in your account within minutes.`,
        {
          kind: 'payout_paid',
          title: `Payout of ${naira(p.amountKobo)} sent`,
          link: '/merchant/finance',
        },
      );
    return this.prisma.payout.findUniqueOrThrow({ where: { id: p.id } });
  }

  private async fail(p: Payout, note: string) {
    const done = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.payout.updateMany({
        where: { id: p.id, status: { in: ['PROCESSING', 'SCHEDULED'] } },
        data: { status: 'FAILED', failedAt: new Date(), note },
      });
      if (!count) return false;
      // The money goes back into the store's payable balance for the next run.
      await tx.ledgerEntry.updateMany({
        where: { payoutId: p.id },
        data: { payoutId: null },
      });
      return true;
    });
    if (done) this.logger.warn(`Payout ${p.ref} failed: ${note}`);
    return this.prisma.payout.findUniqueOrThrow({ where: { id: p.id } });
  }

  /** The bank returned a payout after it was sent: the money is owed again. */
  private async reversed(p: Payout) {
    await this.prisma.$transaction(async (tx) => {
      await tx.payout.update({
        where: { id: p.id },
        data: {
          status: 'FAILED',
          failedAt: new Date(),
          note: 'The bank returned this payout. The money is back in the store’s balance; check the account details.',
        },
      });
      await tx.ledgerEntry.updateMany({
        where: { payoutId: p.id, type: 'PAYOUT' },
        data: { status: 'REVERSED' },
      });
      await tx.ledgerEntry.updateMany({
        where: { payoutId: p.id, type: { not: 'PAYOUT' } },
        data: { status: 'READY', payoutId: null },
      });
    });
    await this.notify.merchant(
      p.merchantId,
      `Your WakaTrade payout ${p.ref} of ${naira(p.amountKobo)} was returned by the bank. The money is back in your balance and will be sent in the next payout. Please check your payout account in Settings.`,
      {
        kind: 'payout_returned',
        title: `Payout ${p.ref} was returned`,
        link: '/merchant/settings?tab=payouts',
      },
    );
    return this.prisma.payout.findUniqueOrThrow({ where: { id: p.id } });
  }

  /** For the admin page: payable balances not yet in a payout. */
  async payableNow() {
    const rows = await this.prisma.$queryRaw<
      {
        merchantId: string;
        name: string;
        total: bigint;
        verified: boolean;
        status: string;
      }[]
    >`
      SELECT m.id AS "merchantId", m.name, SUM(e."amountKobo")::bigint AS total,
             (m."payoutVerifiedAt" IS NOT NULL) AS verified, m.status::text AS status
      FROM "LedgerEntry" e JOIN "Merchant" m ON m.id = e."merchantId"
      WHERE e.status = 'READY' AND e."payoutId" IS NULL
      GROUP BY m.id
      ORDER BY total DESC
      LIMIT 200`;
    return rows;
  }
}
