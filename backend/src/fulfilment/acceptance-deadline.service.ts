import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env';
import { naira } from '../common/money';
import { OrderNotifier } from '../messaging/order-notifier.service';
import { PrismaService } from '../prisma/prisma.service';
import { FulfilmentService } from './fulfilment.service';

const SWEEP_EVERY_MS = 30_000;
const BATCH = 50;

/**
 * Merchant acceptance SLA (PRD §8.4): reminds the store before the deadline and
 * cancels and refunds sub-orders nobody accepted in time. Safe with several API
 * instances: reminders are claimed with a conditional update, and each
 * cancellation re-checks the sub-order under a row lock.
 */
@Injectable()
export class AcceptanceDeadlineService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(AcceptanceDeadlineService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly fulfilment: FulfilmentService,
    private readonly notify: OrderNotifier,
    private readonly config: ConfigService<Env, true>,
  ) {}

  onModuleInit() {
    if (!this.config.get('BACKGROUND_JOBS', { infer: true })) return;
    this.timer = setInterval(() => {
      this.sweep().catch((e: unknown) =>
        this.logger.error(`Acceptance sweep failed: ${String(e)}`),
      );
    }, SWEEP_EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async sweep(now = new Date()) {
    const reminded = await this.sendReminders(now);
    const cancelled = await this.cancelOverdue(now);
    return { reminded, cancelled };
  }

  /** Returns the refs of sub-orders that were cancelled. */
  async cancelOverdue(now = new Date()): Promise<string[]> {
    const due = await this.prisma.merchantOrder.findMany({
      where: { fulfilmentStatus: 'PENDING_ACCEPTANCE', acceptBy: { lte: now } },
      orderBy: { acceptBy: 'asc' },
      take: BATCH,
      select: { id: true },
    });
    const cancelled: string[] = [];
    for (const { id } of due) {
      try {
        const ref = await this.fulfilment.cancelForTimeout(id, now);
        if (ref) cancelled.push(ref);
      } catch (e) {
        // One bad sub-order mustn't stop the rest; it is retried next sweep.
        this.logger.error(
          `Couldn’t cancel overdue sub-order ${id}: ${String(e)}`,
        );
      }
    }
    if (cancelled.length)
      this.logger.log(
        `Cancelled ${cancelled.length} sub-order(s) not accepted in time`,
      );
    return cancelled;
  }

  /** Returns the refs of sub-orders whose merchant was reminded. */
  async sendReminders(now = new Date()): Promise<string[]> {
    const lead =
      this.config.get('ACCEPT_REMINDER_MINUTES', { infer: true }) * 60_000;
    const due = await this.prisma.merchantOrder.findMany({
      where: {
        fulfilmentStatus: 'PENDING_ACCEPTANCE',
        reminderSentAt: null,
        acceptBy: { gt: now, lte: new Date(now.getTime() + lead) },
      },
      take: BATCH,
      include: { items: { select: { qty: true, unitPriceKobo: true } } },
    });
    const sent: string[] = [];
    for (const mo of due) {
      const claimed = await this.prisma.merchantOrder.updateMany({
        where: { id: mo.id, reminderSentAt: null },
        data: { reminderSentAt: now },
      });
      if (!claimed.count) continue;
      const minutes = Math.max(
        1,
        Math.round((mo.acceptBy!.getTime() - now.getTime()) / 60_000),
      );
      const total =
        mo.items.reduce((s, i) => s + i.unitPriceKobo * BigInt(i.qty), 0n) +
        mo.deliveryFeeKobo -
        mo.discountKobo;
      await this.notify.merchant(
        mo.merchantId,
        `Reminder: order ${mo.ref} (${naira(total)}) is waiting for you. Accept or reject it within ${minutes} minutes, or it will be cancelled and refunded automatically.`,
        {
          kind: 'order_reminder',
          title: `Accept ${mo.ref} within ${minutes} min`,
          link: `/merchant/orders/${mo.ref}`,
        },
      );
      sent.push(mo.ref);
    }
    return sent;
  }
}
