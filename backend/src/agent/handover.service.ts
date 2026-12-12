import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AuthUser } from '../auth/session.service';
import { MessagingService } from '../messaging/messaging.service';
import { PrismaService } from '../prisma/prisma.service';
import { supportStatus } from './wording';

/**
 * Human handover (PRD §7.5). While a handover is open the assistant stays silent in
 * that chat; inbound messages are still stored, so support sees everything.
 */
@Injectable()
export class HandoverService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly messaging: MessagingService,
  ) {}

  openFor(phone: string) {
    return this.prisma.supportHandover.findFirst({
      where: { phone, status: 'OPEN' },
    });
  }

  /** Opens a handover, or returns the one already open for this number. */
  async open(input: {
    phone: string;
    userId: string | null;
    conversationId: string | null;
    reason: string;
    summary: string;
  }) {
    const status = supportStatus();
    try {
      const h = await this.prisma.supportHandover.create({ data: input });
      return { ...h, ...status, alreadyOpen: false };
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002'
      ) {
        const h = await this.openFor(input.phone);
        if (h) return { ...h, ...status, alreadyOpen: true };
      }
      throw e;
    }
  }

  async list(status: 'OPEN' | 'RESOLVED' = 'OPEN') {
    const rows = await this.prisma.supportHandover.findMany({
      where: { status },
      orderBy: { createdAt: status === 'OPEN' ? 'asc' : 'desc' },
      take: 100,
      include: { user: { select: { name: true } } },
    });
    return rows.map((h) => ({
      id: h.id,
      phone: h.phone,
      customerName: h.user?.name ?? null,
      reason: h.reason,
      summary: h.summary,
      status: h.status,
      createdAt: h.createdAt,
      resolvedAt: h.resolvedAt,
    }));
  }

  /** The handover plus the chat around it, oldest first, for the support person. */
  async detail(id: string) {
    const h = await this.prisma.supportHandover.findUnique({
      where: { id },
      include: {
        user: { select: { id: true, name: true } },
        resolvedBy: { select: { name: true } },
      },
    });
    if (!h) throw new NotFoundException('Handover not found');
    const [messages, orders] = await Promise.all([
      this.prisma.message.findMany({
        where: {
          phone: h.phone,
          channel: 'WHATSAPP',
          createdAt: { gte: new Date(h.createdAt.getTime() - 24 * 3600_000) },
        },
        orderBy: [{ createdAt: 'asc' }, { seq: 'asc' }],
        take: 200,
      }),
      h.userId
        ? this.prisma.order.findMany({
            where: { customerId: h.userId },
            orderBy: { createdAt: 'desc' },
            take: 5,
            select: { ref: true, paymentStatus: true, createdAt: true },
          })
        : [],
    ]);
    return {
      id: h.id,
      phone: h.phone,
      customer: h.user,
      reason: h.reason,
      summary: h.summary,
      status: h.status,
      createdAt: h.createdAt,
      resolvedAt: h.resolvedAt,
      resolvedBy: h.resolvedBy?.name ?? null,
      resolutionNote: h.resolutionNote,
      recentOrders: orders,
      messages: messages.map((m) => ({
        at: m.createdAt,
        direction: m.direction,
        text: messageText(m.body),
      })),
    };
  }

  /** A support person writes to the customer from the admin portal. */
  async reply(id: string, staff: AuthUser, text: string) {
    const h = await this.prisma.supportHandover.findUnique({ where: { id } });
    if (!h) throw new NotFoundException('Handover not found');
    if (h.status !== 'OPEN')
      throw new ConflictException('This handover is already resolved');
    await this.messaging.sendWhatsApp(h.phone, { kind: 'text', text });
    await this.prisma.auditLog.create({
      data: {
        actorId: staff.id,
        actorRole: staff.roles.includes('ADMIN') ? 'ADMIN' : 'SUPPORT',
        action: 'handover.replied',
        targetType: 'SupportHandover',
        targetId: id,
        data: { length: text.length },
      },
    });
    return { sent: true };
  }

  /** Closes the handover; the assistant answers this number again from the next message. */
  async resolve(id: string, staff: AuthUser, note: string) {
    const done = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.supportHandover.updateMany({
        where: { id, status: 'OPEN' },
        data: {
          status: 'RESOLVED',
          resolvedAt: new Date(),
          resolvedById: staff.id,
          resolutionNote: note,
        },
      });
      if (!count) return null;
      await tx.auditLog.create({
        data: {
          actorId: staff.id,
          actorRole: staff.roles.includes('ADMIN') ? 'ADMIN' : 'SUPPORT',
          action: 'handover.resolved',
          targetType: 'SupportHandover',
          targetId: id,
          data: { note },
        },
      });
      return tx.supportHandover.findUniqueOrThrow({ where: { id } });
    });
    if (!done) {
      const exists = await this.prisma.supportHandover.findUnique({
        where: { id },
      });
      if (!exists) throw new NotFoundException('Handover not found');
      throw new ConflictException('This handover is already resolved');
    }
    await this.messaging
      .sendWhatsApp(done.phone, {
        kind: 'text',
        text: 'Thanks for your patience. This chat is back with the WakaTrade shopping assistant — send *menu* any time, or tell me what you’re looking for.',
      })
      .catch(() => undefined);
    return { id: done.id, status: done.status, resolvedAt: done.resolvedAt };
  }
}

/** Readable text of a stored message body (text, buttons, or a button tap). */
export function messageText(body: Prisma.JsonValue): string {
  type Stored = {
    text?: string | { body?: string };
    interactive?: { button_reply?: { id?: string; title?: string } };
    type?: string;
    kind?: string;
  };
  const b = (body ?? {}) as Stored;
  if (typeof b.text === 'string') return b.text;
  if (b.text?.body) return b.text.body;
  const tap = b.interactive?.button_reply;
  if (tap) return `[tapped: ${tap.title || tap.id}]`;
  return `[${b.type ?? b.kind ?? 'message'}]`;
}
