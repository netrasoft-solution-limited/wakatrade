import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env';
import { PromotionsService } from '../promotions/promotions.service';
import { PrismaService } from '../prisma/prisma.service';

const SWEEP_EVERY_MS = 30_000;
const BATCH = 50;

/**
 * Releases stock for orders whose payment window ran out (PRD §10.3). Uses
 * FOR UPDATE SKIP LOCKED so several API instances can run it without
 * double-releasing, and re-checks the status inside the transaction so an order
 * paid at the last moment is never failed.
 */
@Injectable()
export class ReservationExpiryService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ReservationExpiryService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    private readonly promotions: PromotionsService,
  ) {}

  onModuleInit() {
    if (!this.config.get('BACKGROUND_JOBS', { infer: true })) return;
    this.timer = setInterval(() => {
      this.releaseExpired().catch((e: unknown) =>
        this.logger.error(`Hold sweep failed: ${String(e)}`),
      );
    }, SWEEP_EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  /** Returns the refs of orders that were expired. */
  async releaseExpired(now = new Date()): Promise<string[]> {
    return this.prisma.$transaction(async (tx) => {
      const due = await tx.$queryRaw<{ id: string; ref: string }[]>`
        SELECT id, ref FROM "Order"
        WHERE "paymentStatus" = 'AWAITING_PAYMENT' AND "holdUntil" <= ${now}
        ORDER BY "holdUntil"
        LIMIT ${BATCH}
        FOR UPDATE SKIP LOCKED`;

      for (const { id } of due) {
        const held = await tx.stockReservation.findMany({
          where: { orderId: id, status: 'HELD' },
        });
        for (const r of held) {
          await tx.variant.update({
            where: { id: r.variantId },
            data: { stock: { increment: r.qty } },
          });
        }
        await tx.stockReservation.updateMany({
          where: { orderId: id, status: 'HELD' },
          data: { status: 'RELEASED' },
        });
        if (held.length) {
          await tx.inventoryMovement.createMany({
            data: held.map((r) => ({
              variantId: r.variantId,
              delta: r.qty,
              reason: 'RESERVATION_RELEASE' as const,
              refType: 'Order',
              refId: id,
            })),
          });
        }
        await tx.order.update({
          where: { id },
          data: { paymentStatus: 'PAYMENT_FAILED' },
        });
        // Unpaid: the promotion uses it held go back.
        await this.promotions.release(tx, id);
        await tx.merchantOrder.updateMany({
          where: { orderId: id, fulfilmentStatus: 'PENDING_ACCEPTANCE' },
          data: {
            fulfilmentStatus: 'CANCELLED',
            cancelReason: 'payment_not_received',
          },
        });
        await tx.orderEvent.create({
          data: {
            orderId: id,
            field: 'PAYMENT',
            fromStatus: 'AWAITING_PAYMENT',
            toStatus: 'PAYMENT_FAILED',
            actorType: 'SYSTEM',
            note: 'Payment window expired; reserved stock released',
          },
        });
      }
      if (due.length)
        this.logger.log(`Released holds for ${due.length} unpaid order(s)`);
      return due.map((d) => d.ref);
    });
  }
}
