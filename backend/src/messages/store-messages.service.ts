import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { Channel } from '@prisma/client';
import type { AuthUser } from '../auth/session.service';
import { RateLimiter } from '../common/rate-limit';
import { MessagingService } from '../messaging/messaging.service';
import { NotificationsService } from '../messaging/notifications.service';
import { OrderNotifier } from '../messaging/order-notifier.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';

export const REPLY_PREFIX = 'storemsg:reply:';
const RELAY_TTL_S = 15 * 60;
const relayKey = (phone: string) => `storemsg:relay:${phone}`;
const MAX_LEN = 1000;
/** One alert per conversation per half hour, however many messages arrive. */
const ALERT_EVERY_HOURS = 0.5;

const clean = (text: string) => {
  const t = text.trim();
  if (!t) throw new BadRequestException('Write a message first.');
  if (t.length > MAX_LEN)
    throw new BadRequestException(
      `Messages can be up to ${MAX_LEN} characters.`,
    );
  return t;
};

const SUB_REF = /^WT-\d{6}-[A-Z0-9]{4,8}-[A-Z]$/;

/**
 * Customer ↔ store messages about an order (PRD §7.3, §8.4), relayed through
 * WakaTrade so neither side gets the other's phone number. One conversation per
 * sub-order; only the customer who paid for it and that store's team can use it.
 */
@Injectable()
export class StoreMessagesService {
  private readonly logger = new Logger(StoreMessagesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly limiter: RateLimiter,
    private readonly messaging: MessagingService,
    private readonly notifier: OrderNotifier,
    private readonly notifications: NotificationsService,
  ) {}

  /* ---------- Store side ---------- */

  async inbox(merchantId: string) {
    const rows = await this.prisma.storeConversation.findMany({
      where: { merchantId },
      orderBy: { lastMessageAt: 'desc' },
      take: 200,
      include: {
        merchantOrder: {
          select: { ref: true, order: { select: { contactName: true } } },
        },
        messages: { orderBy: { seq: 'desc' }, take: 1 },
      },
    });
    const unread = await this.unreadByConversation(merchantId);
    return {
      unread: [...unread.values()].reduce((a, b) => a + b, 0),
      conversations: rows.map((c) => ({
        id: c.id,
        orderRef: c.merchantOrder.ref,
        customer: c.merchantOrder.order.contactName.split(' ')[0],
        lastMessage: c.messages[0]
          ? {
              body: c.messages[0].body,
              sender: c.messages[0].sender,
              at: c.messages[0].createdAt,
            }
          : null,
        unread: unread.get(c.id) ?? 0,
        lastMessageAt: c.lastMessageAt,
      })),
    };
  }

  /** Customer messages the store hasn't opened yet. */
  async storeUnread(merchantId: string) {
    return [...(await this.unreadByConversation(merchantId)).values()].reduce(
      (a, b) => a + b,
      0,
    );
  }

  private async unreadByConversation(merchantId: string) {
    const rows = await this.prisma.$queryRaw<{ id: string; n: number }[]>`
      SELECT c.id, COUNT(m.id)::int AS n
      FROM "StoreConversation" c
      JOIN "StoreMessage" m ON m."conversationId" = c.id AND m.sender = 'CUSTOMER'
      WHERE c."merchantId" = ${merchantId}::uuid
        AND (c."storeReadAt" IS NULL OR m."createdAt" > c."storeReadAt")
      GROUP BY c.id`;
    return new Map(rows.map((r) => [r.id, r.n]));
  }

  /** The thread for a sub-order (empty if nobody has written yet); opening it marks it read. */
  async storeThread(merchantId: string, subRef: string) {
    const mo = await this.storeOrder(merchantId, subRef);
    const conv = await this.prisma.storeConversation.findUnique({
      where: { merchantOrderId: mo.id },
      include: { messages: { orderBy: { seq: 'asc' }, take: 500 } },
    });
    if (conv)
      await this.prisma.storeConversation.update({
        where: { id: conv.id },
        data: { storeReadAt: new Date() },
      });
    const staff = await this.names(
      conv?.messages
        .filter((m) => m.sender === 'STORE')
        .map((m) => m.senderUserId) ?? [],
    );
    return {
      id: conv?.id ?? null,
      orderRef: mo.ref,
      customer: mo.order.contactName.split(' ')[0],
      fulfilmentStatus: mo.fulfilmentStatus,
      messages: (conv?.messages ?? []).map((m) => ({
        id: m.id,
        sender: m.sender,
        senderName:
          m.sender === 'STORE'
            ? (staff.get(m.senderUserId ?? '') ?? 'Your team')
            : mo.order.contactName.split(' ')[0],
        body: m.body,
        channel: m.channel,
        at: m.createdAt,
      })),
    };
  }

  async storeSend(
    user: AuthUser,
    merchantId: string,
    subRef: string,
    text: string,
  ) {
    const body = clean(text);
    const mo = await this.storeOrder(merchantId, subRef);
    await this.limiter.hit(
      `storemsg:store:${merchantId}`,
      120,
      3600,
      'Too many messages. Try again later.',
    );
    const conv = await this.append(mo, 'STORE', user.id, body, 'WEB');
    await this.prisma.storeConversation.update({
      where: { id: conv.id },
      data: { storeReadAt: new Date() },
    });

    // To the customer on WhatsApp, from the WakaTrade number, with a Reply button.
    await this.messaging
      .sendWhatsApp(mo.order.contactPhone, {
        kind: 'buttons',
        text: `💬 *${mo.merchant.name}* about your order ${mo.ref}:\n\n“${body}”`,
        buttons: [{ id: `${REPLY_PREFIX}${conv.id}`, title: 'Reply' }],
      })
      .catch((e) =>
        this.logger.warn(
          `Store message to customer not sent on WhatsApp: ${String(e)}`,
        ),
      );
    return this.storeThread(merchantId, subRef);
  }

  /* ---------- Customer side ---------- */

  /** Every store conversation on the customer's order; opening marks them read. */
  async customerThreads(userId: string, orderRef: string) {
    const order = await this.prisma.order.findUnique({
      where: { ref: orderRef },
      include: {
        merchantOrders: {
          orderBy: { ref: 'asc' },
          include: {
            merchant: { select: { name: true } },
            conversation: {
              include: { messages: { orderBy: { seq: 'asc' }, take: 500 } },
            },
          },
        },
      },
    });
    if (!order || order.customerId !== userId)
      throw new NotFoundException('Order not found');
    const now = new Date();
    await this.prisma.storeConversation.updateMany({
      where: { merchantOrder: { orderId: order.id } },
      data: { customerReadAt: now },
    });
    return {
      canMessage: order.paidAt !== null,
      stores: order.merchantOrders.map((mo) => ({
        subRef: mo.ref,
        store: mo.merchant.name,
        messages: (mo.conversation?.messages ?? []).map((m) => ({
          id: m.id,
          fromYou: m.sender === 'CUSTOMER',
          body: m.body,
          at: m.createdAt,
        })),
      })),
    };
  }

  async customerSend(
    userId: string,
    subRef: string,
    text: string,
    channel: Channel,
  ) {
    const body = clean(text);
    if (!SUB_REF.test(subRef)) throw new NotFoundException('Order not found');
    const mo = await this.prisma.merchantOrder.findUnique({
      where: { ref: subRef },
      include: { order: true, merchant: { select: { name: true } } },
    });
    if (!mo || mo.order.customerId !== userId)
      throw new NotFoundException('Order not found');
    if (!mo.order.paidAt)
      throw new ForbiddenException(
        'You can message the store once your order is paid.',
      );
    await this.limiter.hit(
      `storemsg:customer:${userId}`,
      30,
      3600,
      'Too many messages. Try again later.',
    );
    const conv = await this.append(mo, 'CUSTOMER', userId, body, channel);
    await this.prisma.storeConversation.update({
      where: { id: conv.id },
      data: { customerReadAt: new Date() },
    });

    const link = `/merchant/messages?order=${mo.ref}`;
    const recent = await this.prisma.notification.findFirst({
      where: {
        merchantId: mo.merchantId,
        kind: 'message_new',
        link,
        createdAt: {
          gte: new Date(Date.now() - ALERT_EVERY_HOURS * 3_600_000),
        },
      },
    });
    if (!recent)
      await this.notifier.merchant(
        mo.merchantId,
        `New message from ${mo.order.contactName.split(' ')[0]} about order ${mo.ref}: “${body.slice(0, 200)}${body.length > 200 ? '…' : ''}” Reply in Seller Centre → Messages.`,
        {
          kind: 'message_new',
          title: `Message from ${mo.order.contactName.split(' ')[0]} · ${mo.ref}`,
          body: body.slice(0, 300),
          link,
        },
      );
    return { sent: true, store: mo.merchant.name, subRef: mo.ref };
  }

  /* ---------- WhatsApp relay (the Reply button) ---------- */

  /** After the customer taps Reply: their next WhatsApp message goes to this store. */
  async startRelay(phone: string, conversationId: string) {
    const conv = await this.prisma.storeConversation.findUnique({
      where: { id: conversationId },
      include: {
        customer: { select: { phone: true } },
        merchant: { select: { name: true } },
        merchantOrder: { select: { ref: true } },
      },
    });
    if (!conv || conv.customer.phone !== phone) return null;
    await this.redis.client.set(
      relayKey(phone),
      conversationId,
      'EX',
      RELAY_TTL_S,
    );
    return { store: conv.merchant.name, ref: conv.merchantOrder.ref };
  }

  /** If the customer is replying to a store, takes their message there. Null if not. */
  async takeRelay(phone: string, text: string) {
    const conversationId = await this.redis.client.getdel(relayKey(phone));
    if (!conversationId) return null;
    const conv = await this.prisma.storeConversation.findUnique({
      where: { id: conversationId },
      include: {
        merchant: { select: { name: true } },
        merchantOrder: { select: { ref: true } },
      },
    });
    if (!conv) return null;
    if (/^\s*(cancel|stop)\s*$/i.test(text))
      return { cancelled: true as const, store: conv.merchant.name };
    await this.customerSend(
      conv.customerId,
      conv.merchantOrder.ref,
      text,
      'WHATSAPP',
    );
    return { cancelled: false as const, store: conv.merchant.name };
  }

  /* ---------- helpers ---------- */

  private async storeOrder(merchantId: string, subRef: string) {
    if (!SUB_REF.test(subRef)) throw new NotFoundException('Order not found');
    const mo = await this.prisma.merchantOrder.findUnique({
      where: { ref: subRef },
      include: { order: true, merchant: { select: { name: true } } },
    });
    // Same answer for another store's order and no order, so refs can't be probed.
    if (
      !mo ||
      mo.merchantId !== merchantId ||
      !mo.order.paidAt ||
      !mo.order.customerId
    )
      throw new NotFoundException('Order not found');
    return mo;
  }

  private async append(
    mo: {
      id: string;
      merchantId: string;
      order: { customerId: string | null };
    },
    sender: 'CUSTOMER' | 'STORE',
    senderUserId: string,
    body: string,
    channel: Channel,
  ) {
    const now = new Date();
    const conv = await this.prisma.storeConversation.upsert({
      where: { merchantOrderId: mo.id },
      create: {
        merchantOrderId: mo.id,
        merchantId: mo.merchantId,
        customerId: mo.order.customerId!,
        lastMessageAt: now,
      },
      update: { lastMessageAt: now },
    });
    await this.prisma.storeMessage.create({
      data: { conversationId: conv.id, sender, senderUserId, body, channel },
    });
    return conv;
  }

  private async names(ids: (string | null)[]) {
    const unique = [...new Set(ids.filter((x): x is string => !!x))];
    if (!unique.length) return new Map<string, string>();
    const users = await this.prisma.user.findMany({
      where: { id: { in: unique } },
      select: { id: true, name: true },
    });
    return new Map(users.map((u) => [u.id, u.name.split(' ')[0]]));
  }
}
