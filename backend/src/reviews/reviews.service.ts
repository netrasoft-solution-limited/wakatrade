import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AuthUser } from '../auth/session.service';
import { RateLimiter } from '../common/rate-limit';
import { MessagingService } from '../messaging/messaging.service';
import { NotificationsService } from '../messaging/notifications.service';
import { PrismaService } from '../prisma/prisma.service';

/** How long after delivery a customer can review. */
export const REVIEW_WINDOW_DAYS = 60;
const DAY_MS = 86_400_000;
const DELIVERED = ['DELIVERED', 'COMPLETED'] as const;

/** "Ada Okafor" → "Ada O." */
export const shortName = (full: string) => {
  const [first, ...rest] = full.trim().split(/\s+/);
  const last = rest.at(-1);
  return last ? `${first} ${last[0].toUpperCase()}.` : first;
};

const stars = (n: number) => '★'.repeat(n) + '☆'.repeat(5 - n);

/**
 * Product reviews (PRD §13): only verified buyers, only after delivery, one per
 * product per sub-order. Stores reply publicly and can report abuse; WakaTrade
 * hides or restores reported reviews. Hidden reviews are never shown or counted.
 */
@Injectable()
export class ReviewsService {
  private readonly logger = new Logger(ReviewsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly limiter: RateLimiter,
    private readonly notifications: NotificationsService,
    private readonly messaging: MessagingService,
  ) {}

  /* ---------- Public ---------- */

  /** Average, count and 1–5 star breakdown of published reviews. */
  async summary(productId: string) {
    const rows = await this.prisma.review.groupBy({
      by: ['rating'],
      where: { productId, status: 'PUBLISHED' },
      _count: true,
    });
    const count = rows.reduce((s, r) => s + r._count, 0);
    const total = rows.reduce((s, r) => s + r.rating * r._count, 0);
    return {
      average: count ? Math.round((total / count) * 10) / 10 : null,
      count,
      distribution: Object.fromEntries(
        [5, 4, 3, 2, 1].map((star) => [
          star,
          rows.find((r) => r.rating === star)?._count ?? 0,
        ]),
      ),
    };
  }

  async forProduct(productId: string, page: number) {
    const product = await this.prisma.product.findFirst({
      where: {
        id: productId,
        status: 'PUBLISHED',
        merchant: { status: 'APPROVED' },
      },
      select: { id: true, merchant: { select: { name: true } } },
    });
    if (!product) throw new NotFoundException('Product not found');
    const take = 10;
    const [items, summary] = await Promise.all([
      this.prisma.review.findMany({
        where: { productId, status: 'PUBLISHED' },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * take,
        take,
        include: {
          merchantOrder: {
            select: { order: { select: { contactName: true } } },
          },
        },
      }),
      this.summary(productId),
    ]);
    return {
      ...summary,
      page,
      hasMore: page * take < summary.count,
      items: items.map((r) => ({
        id: r.id,
        name: shortName(r.merchantOrder.order.contactName),
        rating: r.rating,
        body: r.body,
        at: r.createdAt,
        edited: r.updatedAt.getTime() - r.createdAt.getTime() > 60_000,
        reply: r.reply
          ? { body: r.reply, at: r.repliedAt, store: product.merchant.name }
          : null,
      })),
    };
  }

  /* ---------- Customer ---------- */

  /** What the customer can rate on their order, and what they already said. */
  async forOrder(userId: string, orderRef: string) {
    const order = await this.prisma.order.findUnique({
      where: { ref: orderRef },
      include: {
        merchantOrders: {
          orderBy: { ref: 'asc' },
          include: {
            merchant: { select: { name: true } },
            items: { include: { variant: { select: { productId: true } } } },
            reviews: true,
          },
        },
      },
    });
    if (!order || order.customerId !== userId)
      throw new NotFoundException('Order not found');
    return {
      stores: order.merchantOrders.map((mo) => {
        const open = this.reviewOpen(mo);
        // One entry per product, even if several options were bought.
        const products = new Map<
          string,
          { productId: string; name: string; imageUrl: string | null }
        >();
        for (const i of mo.items)
          if (!products.has(i.variant.productId))
            products.set(i.variant.productId, {
              productId: i.variant.productId,
              name: i.productName,
              imageUrl: i.imageUrl,
            });
        return {
          subRef: mo.ref,
          store: mo.merchant.name,
          canReview: open.ok,
          reason: open.ok ? null : open.reason,
          products: [...products.values()].map((p) => {
            const r = mo.reviews.find((x) => x.productId === p.productId);
            return {
              ...p,
              review: r
                ? {
                    rating: r.rating,
                    body: r.body,
                    status: r.status,
                    reply: r.reply,
                    repliedAt: r.repliedAt,
                  }
                : null,
            };
          }),
        };
      }),
    };
  }

  /** Creates or edits the customer's review of one product on one delivered sub-order. */
  async upsert(
    userId: string,
    input: {
      orderRef: string;
      subRef: string;
      productId: string;
      rating: number;
      body?: string;
    },
  ) {
    if (!input.subRef.startsWith(`${input.orderRef}-`))
      throw new BadRequestException('Invalid order reference');
    const mo = await this.prisma.merchantOrder.findUnique({
      where: { ref: input.subRef },
      include: {
        order: { select: { customerId: true, contactName: true } },
        merchant: { select: { name: true } },
        items: { include: { variant: { select: { productId: true } } } },
      },
    });
    if (!mo || mo.order.customerId !== userId)
      throw new NotFoundException('Order not found');
    const item = mo.items.find((i) => i.variant.productId === input.productId);
    if (!item) throw new NotFoundException('That product isn’t on this order');
    const open = this.reviewOpen(mo);
    if (!open.ok) throw new ForbiddenException(open.reason);
    await this.limiter.hit(
      `review:${userId}`,
      30,
      3600,
      'Too many reviews at once. Try again later.',
    );

    const body = (input.body ?? '').trim();
    const existing = await this.prisma.review.findUnique({
      where: {
        merchantOrderId_productId: {
          merchantOrderId: mo.id,
          productId: input.productId,
        },
      },
    });
    if (existing?.status === 'HIDDEN')
      throw new ConflictException(
        'This review was removed by WakaTrade and can’t be edited.',
      );
    const review = await this.prisma.review.upsert({
      where: {
        merchantOrderId_productId: {
          merchantOrderId: mo.id,
          productId: input.productId,
        },
      },
      create: {
        productId: input.productId,
        merchantId: mo.merchantId,
        merchantOrderId: mo.id,
        customerId: userId,
        rating: input.rating,
        body,
      },
      update: { rating: input.rating, body },
    });
    if (!existing)
      await this.notifications.toStore(mo.merchantId, {
        kind: 'review_new',
        title: `${stars(input.rating)} for ${item.productName}`,
        body: body
          ? `“${body.slice(0, 280)}” — ${shortName(mo.order.contactName)}`
          : `${shortName(mo.order.contactName)} rated it ${input.rating} out of 5.`,
        link: `/merchant/reviews?focus=${review.id}`,
      });
    return review;
  }

  private reviewOpen(mo: {
    fulfilmentStatus: string;
    deliveredAt: Date | null;
  }): { ok: true } | { ok: false; reason: string } {
    if (
      !(DELIVERED as readonly string[]).includes(mo.fulfilmentStatus) ||
      !mo.deliveredAt
    )
      return {
        ok: false,
        reason: 'You can review items once they’ve been delivered.',
      };
    if (Date.now() - mo.deliveredAt.getTime() > REVIEW_WINDOW_DAYS * DAY_MS)
      return {
        ok: false,
        reason: `Reviews close ${REVIEW_WINDOW_DAYS} days after delivery.`,
      };
    return { ok: true };
  }

  /* ---------- Store ---------- */

  async forStore(
    merchantId: string,
    filter: 'all' | 'unreplied' | 'low',
    page: number,
  ) {
    const take = 30;
    const where: Prisma.ReviewWhereInput = {
      merchantId,
      ...(filter === 'unreplied' ? { reply: null, status: 'PUBLISHED' } : {}),
      ...(filter === 'low' ? { rating: { lte: 2 } } : {}),
    };
    const [items, total, ratings, unreplied] = await Promise.all([
      this.prisma.review.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * take,
        take,
        include: {
          product: { select: { id: true, name: true } },
          merchantOrder: {
            select: { ref: true, order: { select: { contactName: true } } },
          },
        },
      }),
      this.prisma.review.count({ where }),
      this.prisma.review.groupBy({
        by: ['rating'],
        where: { merchantId, status: 'PUBLISHED' },
        _count: true,
      }),
      this.prisma.review.count({
        where: { merchantId, status: 'PUBLISHED', reply: null },
      }),
    ]);
    const count = ratings.reduce((s, r) => s + r._count, 0);
    return {
      summary: {
        average: count
          ? Math.round(
              (ratings.reduce((s, r) => s + r.rating * r._count, 0) / count) *
                10,
            ) / 10
          : null,
        count,
        unreplied,
        distribution: Object.fromEntries(
          [5, 4, 3, 2, 1].map((star) => [
            star,
            ratings.find((r) => r.rating === star)?._count ?? 0,
          ]),
        ),
      },
      page,
      hasMore: page * take < total,
      items: items.map((r) => ({
        id: r.id,
        product: r.product,
        orderRef: r.merchantOrder.ref,
        name: shortName(r.merchantOrder.order.contactName),
        rating: r.rating,
        body: r.body,
        at: r.createdAt,
        status: r.status,
        reply: r.reply,
        repliedAt: r.repliedAt,
        reported: r.reportedAt !== null,
        moderationNote: r.moderationNote,
      })),
    };
  }

  async reply(user: AuthUser, merchantId: string, id: string, text: string) {
    const r = await this.ownReview(merchantId, id);
    if (r.status === 'HIDDEN')
      throw new ConflictException('This review was removed by WakaTrade.');
    const first = !r.reply;
    await this.prisma.review.update({
      where: { id },
      data: { reply: text.trim(), repliedAt: new Date(), replyById: user.id },
    });
    if (first) {
      // Best effort: tell the customer on WhatsApp.
      const o = await this.prisma.merchantOrder.findUniqueOrThrow({
        where: { id: r.merchantOrderId },
        select: {
          merchant: { select: { name: true } },
          order: { select: { contactPhone: true } },
        },
      });
      await this.messaging
        .sendWhatsApp(o.order.contactPhone, {
          kind: 'text',
          text: `*${o.merchant.name}* replied to your review of ${r.product.name}:\n\n“${text.trim().slice(0, 500)}”`,
        })
        .catch((e) =>
          this.logger.warn(`Review reply not sent to customer: ${String(e)}`),
        );
    }
    return this.storeView(id);
  }

  /** The store asks WakaTrade to look at an abusive or false review. */
  async report(merchantId: string, id: string, reason: string) {
    const r = await this.ownReview(merchantId, id);
    if (r.reportedAt) return this.storeView(id);
    await this.prisma.review.update({
      where: { id },
      data: { reportedAt: new Date(), reportReason: reason.trim() },
    });
    return this.storeView(id);
  }

  private async ownReview(merchantId: string, id: string) {
    const r = await this.prisma.review.findUnique({
      where: { id },
      include: { product: { select: { name: true } } },
    });
    if (!r || r.merchantId !== merchantId)
      throw new NotFoundException('Review not found');
    return r;
  }

  private async storeView(id: string) {
    const r = await this.prisma.review.findUniqueOrThrow({ where: { id } });
    return {
      id: r.id,
      status: r.status,
      reply: r.reply,
      repliedAt: r.repliedAt,
      reported: r.reportedAt !== null,
    };
  }

  /* ---------- WakaTrade admins ---------- */

  async reported() {
    const rows = await this.prisma.review.findMany({
      where: { reportedAt: { not: null } },
      orderBy: [{ status: 'asc' }, { reportedAt: 'desc' }],
      take: 200,
      include: {
        product: { select: { id: true, name: true } },
        merchant: { select: { name: true } },
        merchantOrder: {
          select: { ref: true, order: { select: { contactName: true } } },
        },
      },
    });
    return rows.map((r) => ({
      id: r.id,
      product: r.product,
      store: r.merchant.name,
      orderRef: r.merchantOrder.ref,
      name: shortName(r.merchantOrder.order.contactName),
      rating: r.rating,
      body: r.body,
      at: r.createdAt,
      reportedAt: r.reportedAt,
      reportReason: r.reportReason,
      status: r.status,
      moderationNote: r.moderationNote,
    }));
  }

  async moderate(
    admin: AuthUser,
    id: string,
    action: 'hide' | 'restore' | 'dismiss',
    note: string,
  ) {
    const r = await this.prisma.review.findUnique({ where: { id } });
    if (!r) throw new NotFoundException('Review not found');
    const data: Prisma.ReviewUpdateInput =
      action === 'hide'
        ? { status: 'HIDDEN', moderationNote: note }
        : action === 'restore'
          ? { status: 'PUBLISHED', moderationNote: note }
          : { reportedAt: null, reportReason: null, moderationNote: note };
    await this.prisma.$transaction([
      this.prisma.review.update({ where: { id }, data }),
      this.prisma.auditLog.create({
        data: {
          actorId: admin.id,
          actorRole: 'ADMIN',
          action: `review.${action === 'dismiss' ? 'report_dismissed' : action === 'hide' ? 'hidden' : 'restored'}`,
          targetType: 'Review',
          targetId: id,
          data: { note },
        },
      }),
    ]);
    return { id, status: action === 'hide' ? 'HIDDEN' : 'PUBLISHED' };
  }
}
