import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

export type InAppNotice = {
  kind: string;
  title: string;
  /** Defaults to the WhatsApp text when sent through OrderNotifier. */
  body?: string;
  link?: string;
};

/**
 * In-app notifications for store teams (Seller Centre bell and page). Always
 * best effort: a failure is logged, never thrown, so it can't undo or block the
 * change that caused it.
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * One notification per team member. `ownersOnly` for things only owners act on
   * (payout account, team). `dedupeHours` skips it if the same kind and link was
   * sent to this store within that time (e.g. low stock once a day).
   */
  async toStore(
    merchantId: string,
    n: InAppNotice & { body: string },
    opts: { ownersOnly?: boolean; dedupeHours?: number } = {},
  ) {
    try {
      if (opts.dedupeHours) {
        const recent = await this.prisma.notification.findFirst({
          where: {
            merchantId,
            kind: n.kind,
            link: n.link ?? null,
            createdAt: {
              gte: new Date(Date.now() - opts.dedupeHours * 3_600_000),
            },
          },
          select: { id: true },
        });
        if (recent) return;
      }
      const members = await this.prisma.merchantMember.findMany({
        where: {
          merchantId,
          ...(opts.ownersOnly ? { role: 'OWNER' as const } : {}),
        },
        select: { userId: true },
      });
      if (!members.length) return;
      await this.prisma.notification.createMany({
        data: members.map((m) => ({
          userId: m.userId,
          merchantId,
          kind: n.kind,
          title: n.title.slice(0, 200),
          body: n.body.slice(0, 1000),
          link: n.link ?? null,
        })),
      });
    } catch (e) {
      this.logger.warn(
        `Notification ${n.kind} for ${merchantId} not saved: ${String(e)}`,
      );
    }
  }

  async list(
    userId: string,
    merchantId: string,
    opts: { unreadOnly?: boolean; before?: Date; take?: number },
  ) {
    const take = Math.min(opts.take ?? 30, 100);
    const where = {
      userId,
      merchantId,
      ...(opts.unreadOnly ? { readAt: null } : {}),
      ...(opts.before ? { createdAt: { lt: opts.before } } : {}),
    };
    const [items, unread] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: take + 1,
      }),
      this.unreadCount(userId, merchantId),
    ]);
    const more = items.length > take;
    const page = items.slice(0, take);
    return {
      unread,
      items: page.map((x) => ({
        id: x.id,
        kind: x.kind,
        title: x.title,
        body: x.body,
        link: x.link,
        createdAt: x.createdAt,
        read: x.readAt !== null,
      })),
      /** Pass as ?before= to load older ones. */
      nextBefore: more ? page[page.length - 1].createdAt : null,
    };
  }

  unreadCount(userId: string, merchantId: string) {
    return this.prisma.notification.count({
      where: { userId, merchantId, readAt: null },
    });
  }

  /** Only the user's own notification; anything else is silently ignored. */
  async markRead(userId: string, id: string) {
    await this.prisma.notification.updateMany({
      where: { id, userId, readAt: null },
      data: { readAt: new Date() },
    });
  }

  async markAllRead(userId: string, merchantId: string) {
    const { count } = await this.prisma.notification.updateMany({
      where: { userId, merchantId, readAt: null },
      data: { readAt: new Date() },
    });
    return count;
  }
}
