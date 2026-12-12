import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { AuthUser } from '../auth/session.service';
import { kobo } from '../common/money';
import { OrderNotifier } from '../messaging/order-notifier.service';
import { PrismaService } from '../prisma/prisma.service';
import { productView } from './merchant-products.service';
import { diff, fromJson, validateContent } from './product-input';
import {
  liveContent,
  lockProduct,
  productInclude,
  skusTakenElsewhere,
  writeContent,
} from './product-writer';

type Tx = Prisma.TransactionClient;
export type QueueKind = 'new' | 'edit';

const changedSinceReview = () =>
  new ConflictException({
    code: 'CHANGED_SINCE_REVIEW',
    message:
      'The merchant changed this listing after you opened it. Review the latest version.',
  });

/**
 * Admin product moderation (PRD §9). Two kinds of work: new listings waiting
 * for their first review, and edits to live listings. Every decision names the
 * version reviewed, so a moderator never approves content they didn't see,
 * and is written to the append-only audit log.
 */
@Injectable()
export class ModerationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notify: OrderNotifier,
  ) {}

  async queue(kind?: QueueKind) {
    const [listings, edits] = await Promise.all([
      kind === 'edit'
        ? []
        : this.prisma.product.findMany({
            where: { status: 'PENDING_REVIEW' },
            orderBy: { submittedAt: 'asc' },
            take: 100,
            include: productInclude,
          }),
      kind === 'new'
        ? []
        : this.prisma.productRevision.findMany({
            where: { status: 'PENDING', product: { status: 'PUBLISHED' } },
            orderBy: { submittedAt: 'asc' },
            take: 100,
            include: { product: { include: productInclude } },
          }),
    ]);
    const items = [
      ...listings.map((p) => ({
        kind: 'new' as const,
        productId: p.id,
        version: p.contentVersion,
        name: p.name,
        imageUrl: p.images[0]?.url ?? null,
        priceFromKobo: p.variants.length
          ? kobo(
              p.variants.reduce(
                (m, v) => (v.priceKobo < m ? v.priceKobo : m),
                p.variants[0].priceKobo,
              ),
            )
          : null,
        store: p.merchant,
        submittedAt: p.submittedAt ?? p.updatedAt,
        changed: null as string[] | null,
      })),
      ...edits.map((r) => {
        const next = fromJson(r.content);
        return {
          kind: 'edit' as const,
          productId: r.productId,
          version: r.version,
          name: next.name,
          imageUrl: next.images[0] ?? null,
          priceFromKobo: next.variants.length
            ? kobo(
                next.variants.reduce(
                  (m, v) => (v.priceKobo < m ? v.priceKobo : m),
                  next.variants[0].priceKobo,
                ),
              )
            : null,
          store: r.product.merchant,
          submittedAt: r.submittedAt,
          changed: diff(liveContent(r.product), next).changed,
        };
      }),
    ].sort((a, b) => a.submittedAt.getTime() - b.submittedAt.getTime());
    return {
      counts: { new: listings.length, edit: edits.length },
      items,
    };
  }

  async detail(id: string) {
    const [p, cats, history] = await Promise.all([
      this.prisma.product.findUnique({
        where: { id },
        include: productInclude,
      }),
      this.prisma.category.findMany({
        select: { id: true, slug: true, name: true },
      }),
      this.prisma.auditLog.findMany({
        where: { targetType: 'Product', targetId: id },
        orderBy: { createdAt: 'desc' },
        take: 20,
        include: { actor: { select: { name: true } } },
      }),
    ]);
    if (!p) throw new NotFoundException('Product not found');
    const pending = p.revisions.find((r) => r.status === 'PENDING');
    return {
      ...productView(p, cats),
      merchantStatus: p.merchant.status,
      review:
        pending && p.status === 'PUBLISHED'
          ? {
              kind: 'edit' as const,
              version: pending.version,
              ...diff(liveContent(p), fromJson(pending.content)),
            }
          : p.status === 'PENDING_REVIEW'
            ? { kind: 'new' as const, version: p.contentVersion }
            : null,
      history: history.map((h) => ({
        at: h.createdAt,
        action: h.action,
        by: h.actor?.name ?? null,
        data: h.data,
      })),
    };
  }

  async approve(admin: AuthUser, id: string, version: number) {
    const outcome = await this.prisma.$transaction(async (tx) => {
      await lockProduct(tx, id);
      const p = await tx.product.findUnique({
        where: { id },
        include: productInclude,
      });
      if (!p) throw new NotFoundException('Product not found');
      const pending = p.revisions.find((r) => r.status === 'PENDING');

      if (p.status === 'PUBLISHED' && pending) {
        if (pending.version !== version) throw changedSinceReview();
        const next = fromJson(pending.content);
        const taken = await skusTakenElsewhere(tx, p.merchantId, p.id, next);
        if (taken.size)
          throw new ConflictException({
            code: 'SKU_TAKEN',
            message: `SKU ${[...taken].join(', ')} is now used by another product in this store. Reject with a note so the merchant can change it.`,
          });
        // Approval replaces live content and keeps live stock (PRD §8.3).
        await writeContent(tx, p, next, admin.id);
        await tx.productRevision.update({
          where: { id: pending.id },
          data: {
            status: 'APPROVED',
            decidedAt: new Date(),
            decidedById: admin.id,
          },
        });
        await tx.product.update({
          where: { id },
          data: { moderationNote: null },
        });
        await this.audit(tx, admin, 'revision.approved', id, {
          revisionId: pending.id,
          version: String(version),
        });
        return { p, kind: 'edit' as const };
      }

      if (p.status === 'PENDING_REVIEW') {
        if (p.contentVersion !== version) throw changedSinceReview();
        if (p.merchant.status !== 'APPROVED')
          throw new ConflictException({
            code: 'STORE_NOT_APPROVED',
            message: 'Approve the store before its listings.',
          });
        const errors = validateContent(liveContent(p), true);
        if (Object.keys(errors).length)
          throw new ConflictException({
            code: 'INCOMPLETE_LISTING',
            message:
              'This listing is missing required details; reject it with a note.',
            errors,
          });
        await tx.product.update({
          where: { id },
          data: { status: 'PUBLISHED', moderationNote: null },
        });
        await this.audit(tx, admin, 'listing.approved', id, {
          version: String(version),
        });
        return { p, kind: 'new' as const };
      }
      throw new ConflictException({
        code: 'NOTHING_TO_REVIEW',
        message: 'This listing has nothing waiting for review.',
      });
    });

    await this.notify.merchant(
      outcome.p.merchantId,
      outcome.kind === 'edit'
        ? `Your changes to “${outcome.p.name}” were approved and are now live.`
        : `“${outcome.p.name}” was approved and is now live on WakaTrade.`,
      {
        kind: 'listing_approved',
        title:
          outcome.kind === 'edit'
            ? `Changes to “${outcome.p.name}” are live`
            : `“${outcome.p.name}” is live`,
        link: `/merchant/products/${outcome.p.id}/edit`,
      },
    );
    return this.detail(id);
  }

  async reject(admin: AuthUser, id: string, version: number, note: string) {
    const outcome = await this.prisma.$transaction(async (tx) => {
      await lockProduct(tx, id);
      const p = await tx.product.findUnique({
        where: { id },
        include: productInclude,
      });
      if (!p) throw new NotFoundException('Product not found');
      const pending = p.revisions.find((r) => r.status === 'PENDING');

      if (p.status === 'PUBLISHED' && pending) {
        if (pending.version !== version) throw changedSinceReview();
        // The live listing stays exactly as it was; only the proposal is turned down.
        await tx.productRevision.update({
          where: { id: pending.id },
          data: {
            status: 'REJECTED',
            note,
            decidedAt: new Date(),
            decidedById: admin.id,
          },
        });
        await this.audit(tx, admin, 'revision.rejected', id, {
          revisionId: pending.id,
          note,
        });
        return { p, kind: 'edit' as const };
      }
      if (p.status === 'PENDING_REVIEW') {
        if (p.contentVersion !== version) throw changedSinceReview();
        await tx.product.update({
          where: { id },
          data: { status: 'REJECTED', moderationNote: note },
        });
        await this.audit(tx, admin, 'listing.rejected', id, { note });
        return { p, kind: 'new' as const };
      }
      throw new ConflictException({
        code: 'NOTHING_TO_REVIEW',
        message: 'This listing has nothing waiting for review.',
      });
    });
    await this.notify.merchant(
      outcome.p.merchantId,
      outcome.kind === 'edit'
        ? `Your changes to “${outcome.p.name}” weren’t approved: ${note} The live listing is unchanged. Fix it in Seller Centre and save again.`
        : `“${outcome.p.name}” wasn’t approved: ${note} Fix it in Seller Centre and resubmit.`,
      {
        kind: 'listing_rejected',
        title:
          outcome.kind === 'edit'
            ? `Changes to “${outcome.p.name}” weren’t approved`
            : `“${outcome.p.name}” wasn’t approved`,
        link: `/merchant/products/${outcome.p.id}/edit`,
      },
    );
    return this.detail(id);
  }

  /** Takes a live listing down for a policy problem; the merchant can fix and resubmit. */
  async remove(admin: AuthUser, id: string, note: string) {
    const p = await this.prisma.$transaction(async (tx) => {
      await lockProduct(tx, id);
      const p = await tx.product.findUnique({ where: { id } });
      if (!p) throw new NotFoundException('Product not found');
      if (p.status !== 'PUBLISHED')
        throw new ConflictException({
          code: 'NOT_LIVE',
          message: 'Only live listings can be taken down.',
        });
      await tx.product.update({
        where: { id },
        data: { status: 'REJECTED', moderationNote: note },
      });
      await tx.productRevision.updateMany({
        where: { productId: id, status: 'PENDING' },
        data: {
          status: 'WITHDRAWN',
          decidedAt: new Date(),
          decidedById: admin.id,
        },
      });
      await this.audit(tx, admin, 'listing.removed', id, { note });
      return p;
    });
    await this.notify.merchant(
      p.merchantId,
      `“${p.name}” was taken off WakaTrade: ${note} Fix it in Seller Centre and resubmit.`,
      {
        kind: 'listing_removed',
        title: `“${p.name}” was taken down`,
        link: `/merchant/products/${p.id}/edit`,
      },
    );
    return this.detail(id);
  }

  async auditTrail(targetType?: string, targetId?: string) {
    const rows = await this.prisma.auditLog.findMany({
      where: {
        ...(targetType ? { targetType } : {}),
        ...(targetId ? { targetId } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: { actor: { select: { name: true } } },
    });
    return rows.map((r) => ({
      id: r.id,
      at: r.createdAt,
      action: r.action,
      actor: r.actor?.name ?? null,
      actorRole: r.actorRole,
      targetType: r.targetType,
      targetId: r.targetId,
      data: r.data,
    }));
  }

  private audit(
    tx: Tx,
    admin: AuthUser,
    action: string,
    productId: string,
    data: Record<string, string>,
  ) {
    return tx.auditLog.create({
      data: {
        actorId: admin.id,
        actorRole: 'ADMIN',
        action,
        targetType: 'Product',
        targetId: productId,
        data,
      },
    });
  }
}
