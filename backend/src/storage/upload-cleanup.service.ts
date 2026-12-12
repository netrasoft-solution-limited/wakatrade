import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from './storage.service';

/** Uploads younger than this are left alone: the seller may still be editing. */
export const UNUSED_AFTER_HOURS = 24;
const SWEEP_EVERY_MS = 60 * 60_000;
const BATCH = 100;
export const MAX_PURGE_ATTEMPTS = 5;

/**
 * Removes uploads no one uses, in two steps so a file is never deleted while
 * something still points at it:
 *
 * 1. Retire: an upload older than a day that no product photo, pending listing
 *    edit or past order refers to is marked deleted. Rows are taken with
 *    FOR UPDATE SKIP LOCKED and checked again after locking; product saves hold
 *    FOR SHARE on the uploads they use, so a save and the cleanup never cross.
 *    A retired upload can no longer be used in a listing.
 * 2. Purge: the file is deleted from storage (Publitio or the local folder),
 *    retried later if the provider can't confirm.
 */
@Injectable()
export class UploadCleanupService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(UploadCleanupService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  onModuleInit() {
    if (!this.config.get('BACKGROUND_JOBS', { infer: true })) return;
    this.timer = setInterval(() => {
      this.run().catch((e: unknown) =>
        this.logger.error(`Upload cleanup failed: ${String(e)}`),
      );
    }, SWEEP_EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async run(now = new Date()) {
    const retired = await this.retireUnused(now);
    const purged = await this.purgeRetired();
    if (retired.length || purged.purged || purged.failed)
      this.logger.log(
        `Upload cleanup: ${retired.length} unused, ${purged.purged} removed from storage, ${purged.failed} to retry`,
      );
    return { retired, ...purged };
  }

  /** Step 1. Returns the ids of uploads taken out of use. */
  async retireUnused(now = new Date()): Promise<string[]> {
    const cutoff = new Date(now.getTime() - UNUSED_AFTER_HOURS * 3_600_000);
    return this.prisma.$transaction(async (tx) => {
      const candidates = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "Upload"
        WHERE "deletedAt" IS NULL AND "createdAt" < ${cutoff}
        ORDER BY "createdAt"
        LIMIT ${BATCH}
        FOR UPDATE SKIP LOCKED`;
      if (!candidates.length) return [];
      // Checked after the lock is held, so it sees any save that just finished.
      const unused = await tx.$queryRaw<{ id: string }[]>`
        SELECT u.id FROM "Upload" u
        WHERE u.id = ANY(${candidates.map((c) => c.id)}::uuid[])
          AND NOT EXISTS (SELECT 1 FROM "ProductImage" pi WHERE pi.url = u.url)
          AND NOT EXISTS (SELECT 1 FROM "OrderItem" oi WHERE oi."imageUrl" = u.url)
          AND NOT EXISTS (
            SELECT 1 FROM "ProductRevision" r
            WHERE r.status = 'PENDING' AND r.content -> 'images' ? u.url)`;
      const ids = unused.map((u) => u.id);
      if (ids.length)
        await tx.upload.updateMany({
          where: { id: { in: ids } },
          data: { deletedAt: now },
        });
      return ids;
    });
  }

  /** Step 2. Deletes retired files from storage. */
  async purgeRetired() {
    const due = await this.prisma.upload.findMany({
      where: {
        deletedAt: { not: null },
        purgedAt: null,
        purgeAttempts: { lt: MAX_PURGE_ATTEMPTS },
      },
      orderBy: { deletedAt: 'asc' },
      take: BATCH,
    });
    let purged = 0;
    let failed = 0;
    for (const u of due) {
      try {
        await this.storage.remove(u.provider, u.providerId);
        await this.prisma.upload.update({
          where: { id: u.id },
          data: { purgedAt: new Date(), purgeError: null },
        });
        purged++;
      } catch (e) {
        failed++;
        const attempts = u.purgeAttempts + 1;
        await this.prisma.upload.update({
          where: { id: u.id },
          data: {
            purgeAttempts: attempts,
            purgeError: String(e).slice(0, 300),
          },
        });
        if (attempts >= MAX_PURGE_ATTEMPTS)
          this.logger.error(
            `Giving up removing ${u.url} from ${u.provider} after ${attempts} tries: ${String(e)}`,
          );
      }
    }
    return { purged, failed };
  }
}
