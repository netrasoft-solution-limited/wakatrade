import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import { RefundsService } from './refunds.service';

const SWEEP_EVERY_MS = 30_000;
const BATCH = 20;
/** How long to wait for a webhook before asking the provider ourselves. */
const POLL_AFTER_MS = 10 * 60_000;

/**
 * Sends due refunds and polls refunds stuck in processing (in case a webhook
 * was missed). Safe with several API instances: each send is claimed first.
 */
@Injectable()
export class RefundSweepService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RefundSweepService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly prisma: PrismaService,
    private readonly refunds: RefundsService,
  ) {}

  onModuleInit() {
    if (!this.config.get('BACKGROUND_JOBS', { infer: true })) return;
    this.timer = setInterval(() => {
      this.sweep().catch((e: unknown) =>
        this.logger.error(`Refund sweep failed: ${String(e)}`),
      );
    }, SWEEP_EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async sweep(now = new Date()) {
    const due = await this.prisma.refund.findMany({
      where: { status: 'PENDING', notBefore: { lte: now } },
      orderBy: { notBefore: 'asc' },
      take: BATCH,
      select: { id: true },
    });
    const sent: Record<string, string> = {};
    for (const { id } of due) {
      try {
        sent[id] = await this.refunds.send(id, now);
      } catch (e) {
        this.logger.error(`Refund ${id} send error: ${String(e)}`);
      }
    }

    const stale = await this.prisma.refund.findMany({
      where: {
        status: 'PROCESSING',
        providerRef: { not: null },
        OR: [
          { checkedAt: null },
          { checkedAt: { lte: new Date(now.getTime() - POLL_AFTER_MS) } },
        ],
      },
      take: BATCH,
      select: { id: true },
    });
    const checked: Record<string, string | null> = {};
    for (const { id } of stale) {
      try {
        checked[id] = await this.refunds.reconcile(id, now);
      } catch (e) {
        this.logger.warn(`Refund ${id} status check failed: ${String(e)}`);
      }
    }
    return { sent, checked };
  }
}
