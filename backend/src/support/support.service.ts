import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma, SupportCaseStatus, SupportTopic } from '@prisma/client';
import type { AuthUser } from '../auth/session.service';
import type { Env } from '../config/env';
import { supportRef } from '../common/refs';
import { EmailService } from '../messaging/email.service';
import { NotificationsService } from '../messaging/notifications.service';
import { PrismaService } from '../prisma/prisma.service';

/** Unresolved cases a store can have at once, and new cases per day. */
export const MAX_OPEN_CASES = 10;
export const MAX_NEW_CASES_PER_DAY = 10;

export type CustomerProblem =
  'not_received' | 'wrong_item' | 'damaged' | 'refund' | 'payment' | 'other';
export const PROBLEM_LABEL: Record<CustomerProblem, string> = {
  not_received: 'Order not received',
  wrong_item: 'Wrong item',
  damaged: 'Damaged or faulty item',
  refund: 'Question about a refund',
  payment: 'Payment problem',
  other: 'Something else',
};

export const TOPIC_LABEL: Record<SupportTopic, string> = {
  ORDERS: 'Orders and delivery',
  PAYMENTS: 'Payments and payouts',
  PRODUCTS: 'Products and listings',
  ACCOUNT: 'Account, team and verification',
  TECHNICAL: 'Something isn’t working',
  OTHER: 'Something else',
};

const caseInclude = {
  merchant: { select: { id: true, slug: true, name: true, status: true } },
  customer: { select: { id: true, name: true, email: true } },
  openedBy: { select: { name: true, email: true } },
  merchantOrder: {
    select: {
      ref: true,
      fulfilmentStatus: true,
      deliveryStatus: true,
      order: { select: { paymentStatus: true, createdAt: true } },
    },
  },
  messages: {
    orderBy: { createdAt: 'asc' },
    include: { author: { select: { name: true } } },
  },
} satisfies Prisma.SupportCaseInclude;
type CaseRow = Prisma.SupportCaseGetPayload<{ include: typeof caseInclude }>;

const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

/**
 * Seller support (Seller Centre → Help, PRD §4.5, §11): a store's cases with
 * WakaTrade, answered from the admin portal. Notifications are best effort.
 */
@Injectable()
export class SupportService {
  private readonly logger = new Logger(SupportService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly email: EmailService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  // ── Store side ──────────────────────────────────────────────────────────

  async listForStore(merchantId: string, status?: 'open' | 'resolved') {
    const rows = await this.prisma.supportCase.findMany({
      where: {
        merchantId,
        ...(status === 'open'
          ? { status: { not: 'RESOLVED' } }
          : status === 'resolved'
            ? { status: 'RESOLVED' }
            : {}),
      },
      orderBy: { lastMessageAt: 'desc' },
      take: 100,
      include: {
        merchantOrder: { select: { ref: true } },
        _count: { select: { messages: true } },
      },
    });
    return rows.map((c) => ({
      ref: c.ref,
      topic: c.topic,
      topicLabel: TOPIC_LABEL[c.topic],
      subject: c.subject,
      status: c.status,
      orderRef: c.merchantOrder?.ref ?? null,
      messages: c._count.messages,
      createdAt: c.createdAt,
      lastMessageAt: c.lastMessageAt,
    }));
  }

  async open(
    store: { id: string; name: string },
    user: AuthUser,
    input: {
      topic: SupportTopic;
      subject: string;
      body: string;
      orderRef?: string;
    },
  ) {
    const [unresolved, today] = await Promise.all([
      this.prisma.supportCase.count({
        where: { merchantId: store.id, status: { not: 'RESOLVED' } },
      }),
      this.prisma.supportCase.count({
        where: {
          merchantId: store.id,
          createdAt: { gte: new Date(Date.now() - 86_400_000) },
        },
      }),
    ]);
    if (unresolved >= MAX_OPEN_CASES)
      throw new HttpException(
        {
          code: 'TOO_MANY_OPEN_CASES',
          message: `You have ${unresolved} open cases. Add to one of them, or mark solved ones as solved, before opening another.`,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    if (today >= MAX_NEW_CASES_PER_DAY)
      throw new HttpException(
        {
          code: 'TOO_MANY_NEW_CASES',
          message:
            'You’ve opened a lot of cases today. Add to an existing case and we’ll pick it up.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );

    const merchantOrderId = input.orderRef
      ? await this.storeSubOrder(store.id, input.orderRef)
      : null;

    let created: CaseRow | null = null;
    for (let attempt = 0; !created; attempt++) {
      try {
        created = await this.prisma.supportCase.create({
          data: {
            ref: supportRef(),
            merchantId: store.id,
            openedById: user.id,
            topic: input.topic,
            subject: input.subject,
            merchantOrderId,
            messages: {
              create: {
                authorId: user.id,
                fromStaff: false,
                body: input.body,
              },
            },
          },
          include: caseInclude,
        });
      } catch (e) {
        // Ref collision: try a fresh one (vanishingly rare).
        if (attempt >= 3 || (e as { code?: string }).code !== 'P2002') throw e;
      }
    }
    await this.alertSupportTeam(
      created,
      `New case from ${store.name}`,
      input.body,
    );
    return this.view(created, 'store');
  }

  async detailForStore(merchantId: string, ref: string) {
    return this.view(await this.find(ref, merchantId), 'store');
  }

  /** A store's reply. Replying to a solved case opens it again. */
  async storeReply(
    merchantId: string,
    user: AuthUser,
    ref: string,
    text: string,
  ) {
    const c = await this.find(ref, merchantId);
    await this.prisma.$transaction([
      this.prisma.supportMessage.create({
        data: { caseId: c.id, authorId: user.id, fromStaff: false, body: text },
      }),
      this.prisma.supportCase.update({
        where: { id: c.id },
        data: {
          status: 'OPEN',
          lastMessageAt: new Date(),
          resolvedAt: null,
          resolutionNote: null,
        },
      }),
    ]);
    const updated = await this.find(ref, merchantId);
    await this.alertSupportTeam(
      updated,
      c.status === 'RESOLVED'
        ? `${c.merchant?.name ?? 'The store'} reopened a case`
        : `${c.merchant?.name ?? 'The store'} replied`,
      text,
    );
    return this.view(updated, 'store');
  }

  async storeResolve(merchantId: string, user: AuthUser, ref: string) {
    const c = await this.find(ref, merchantId);
    if (c.status === 'RESOLVED') return this.view(c, 'store');
    await this.prisma.supportCase.update({
      where: { id: c.id },
      data: {
        status: 'RESOLVED',
        resolvedAt: new Date(),
        resolutionNote: `Marked solved by ${firstName(user.name)} at the store`,
      },
    });
    return this.view(await this.find(ref, merchantId), 'store');
  }

  // ── WakaTrade side ──────────────────────────────────────────────────────

  async listForStaff(status: SupportCaseStatus | 'ALL') {
    const [rows, counts] = await Promise.all([
      this.prisma.supportCase.findMany({
        where: status === 'ALL' ? {} : { status },
        // Waiting longest first for open cases; newest activity first otherwise.
        orderBy: { lastMessageAt: status === 'OPEN' ? 'asc' : 'desc' },
        take: 200,
        include: {
          merchant: { select: { name: true, slug: true } },
          customer: { select: { name: true } },
          merchantOrder: { select: { ref: true } },
          _count: { select: { messages: true } },
        },
      }),
      this.prisma.supportCase.groupBy({ by: ['status'], _count: true }),
    ]);
    const n = (s: SupportCaseStatus) =>
      counts.find((c) => c.status === s)?._count ?? 0;
    return {
      counts: {
        open: n('OPEN'),
        answered: n('ANSWERED'),
        resolved: n('RESOLVED'),
      },
      items: rows.map((c) => ({
        ref: c.ref,
        store: c.merchant,
        /** Set for a customer's case (then `store` is null). */
        customer: c.customer ? { name: c.customer.name } : null,
        topic: c.topic,
        topicLabel: TOPIC_LABEL[c.topic],
        subject: c.subject,
        status: c.status,
        orderRef: c.merchantOrder?.ref ?? null,
        messages: c._count.messages,
        createdAt: c.createdAt,
        lastMessageAt: c.lastMessageAt,
      })),
    };
  }

  async detailForStaff(ref: string) {
    return this.view(await this.find(ref), 'staff');
  }

  async staffReply(staff: AuthUser, ref: string, text: string) {
    const c = await this.find(ref);
    await this.prisma.$transaction([
      this.prisma.supportMessage.create({
        data: { caseId: c.id, authorId: staff.id, fromStaff: true, body: text },
      }),
      this.prisma.supportCase.update({
        where: { id: c.id },
        data: {
          status: 'ANSWERED',
          lastMessageAt: new Date(),
          resolvedAt: null,
          resolutionNote: null,
        },
      }),
      this.prisma.auditLog.create({
        data: {
          actorId: staff.id,
          actorRole: staff.roles.includes('ADMIN') ? 'ADMIN' : 'SUPPORT',
          action: 'support.replied',
          targetType: 'SupportCase',
          targetId: c.id,
          data: { ref: c.ref, merchantId: c.merchantId },
        },
      }),
    ]);
    const link = c.merchantId
      ? `/merchant/help/cases/${c.ref}`
      : `/help/${c.ref}`;
    if (c.merchantId)
      await this.notifications.toStore(c.merchantId, {
        kind: 'support_reply',
        title: `WakaTrade support replied: ${c.subject}`,
        body: text,
        link,
      });
    await this.mail(
      c.openedBy.email,
      `WakaTrade support replied to your case ${c.ref}`,
      `${c.openedBy.name ? `Hello ${firstName(c.openedBy.name)},\n\n` : ''}WakaTrade support replied to “${c.subject}” (${c.ref}):\n\n${text}\n\n${c.merchantId ? 'Reply or mark it solved in the Seller Centre' : 'Reply or mark it solved on WakaTrade'}:\n${this.webUrl()}${link}`,
      'support_reply',
    );
    return this.view(await this.find(ref), 'staff');
  }

  async staffResolve(staff: AuthUser, ref: string, note: string) {
    const c = await this.find(ref);
    if (c.status === 'RESOLVED')
      throw new BadRequestException('This case is already resolved.');
    await this.prisma.$transaction([
      this.prisma.supportCase.update({
        where: { id: c.id },
        data: {
          status: 'RESOLVED',
          resolvedAt: new Date(),
          resolutionNote: note,
        },
      }),
      this.prisma.auditLog.create({
        data: {
          actorId: staff.id,
          actorRole: staff.roles.includes('ADMIN') ? 'ADMIN' : 'SUPPORT',
          action: 'support.resolved',
          targetType: 'SupportCase',
          targetId: c.id,
          data: { ref: c.ref, merchantId: c.merchantId, note },
        },
      }),
    ]);
    if (c.merchantId)
      await this.notifications.toStore(c.merchantId, {
        kind: 'support_resolved',
        title: `Case resolved: ${c.subject}`,
        body: `${note}\n\nIf it isn’t sorted, reply to the case and it opens again.`,
        link: `/merchant/help/cases/${c.ref}`,
      });
    else
      await this.mail(
        c.openedBy.email,
        `Your WakaTrade case ${c.ref} is resolved`,
        `${c.openedBy.name ? `Hello ${firstName(c.openedBy.name)},\n\n` : ''}We’ve resolved “${c.subject}” (${c.ref}): ${note}\n\nIf it isn’t sorted, reply on WakaTrade and it opens again:\n${this.webUrl()}/help/${c.ref}`,
        'support_resolved',
      );
    return this.view(await this.find(ref), 'staff');
  }

  // ── Customers ───────────────────────────────────────────────────────────

  /** "Get help with this order": a case about one of the customer's orders. */
  async openForCustomer(
    user: AuthUser,
    input: { orderRef: string; problem: CustomerProblem; body: string },
  ) {
    const ref = input.orderRef.trim().toUpperCase();
    const mo = await this.prisma.merchantOrder.findFirst({
      where: {
        OR: [{ ref }, { order: { ref } }],
        order: { customerId: user.id },
      },
      orderBy: { ref: 'asc' },
      select: { id: true, ref: true, merchant: { select: { name: true } } },
    });
    if (!mo) throw new NotFoundException('Order not found');
    const open = await this.prisma.supportCase.count({
      where: { customerId: user.id, status: { not: 'RESOLVED' } },
    });
    if (open >= 5)
      throw new HttpException(
        {
          code: 'TOO_MANY_OPEN_CASES',
          message:
            'You have 5 open requests. Add to one of them and we’ll pick it up.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    let created: CaseRow | null = null;
    for (let attempt = 0; !created; attempt++) {
      try {
        created = await this.prisma.supportCase.create({
          data: {
            ref: supportRef(),
            customerId: user.id,
            openedById: user.id,
            topic: input.problem === 'payment' ? 'PAYMENTS' : 'ORDERS',
            subject:
              `${PROBLEM_LABEL[input.problem]} · ${mo.ref} (${mo.merchant.name})`.slice(
                0,
                120,
              ),
            merchantOrderId: mo.id,
            messages: {
              create: { authorId: user.id, fromStaff: false, body: input.body },
            },
          },
          include: caseInclude,
        });
      } catch (e) {
        if (attempt >= 3 || (e as { code?: string }).code !== 'P2002') throw e;
      }
    }
    await this.alertSupportTeam(created, 'New customer request', input.body);
    return this.view(created, 'customer');
  }

  async listForCustomer(customerId: string) {
    const rows = await this.prisma.supportCase.findMany({
      where: { customerId },
      orderBy: { lastMessageAt: 'desc' },
      take: 50,
      include: { merchantOrder: { select: { ref: true } } },
    });
    return rows.map((c) => ({
      ref: c.ref,
      subject: c.subject,
      status: c.status,
      orderRef: c.merchantOrder?.ref ?? null,
      lastMessageAt: c.lastMessageAt,
    }));
  }

  async detailForCustomer(customerId: string, ref: string) {
    return this.view(await this.find(ref, undefined, customerId), 'customer');
  }

  async customerReply(user: AuthUser, ref: string, text: string) {
    const c = await this.find(ref, undefined, user.id);
    await this.prisma.$transaction([
      this.prisma.supportMessage.create({
        data: { caseId: c.id, authorId: user.id, fromStaff: false, body: text },
      }),
      this.prisma.supportCase.update({
        where: { id: c.id },
        data: {
          status: 'OPEN',
          lastMessageAt: new Date(),
          resolvedAt: null,
          resolutionNote: null,
        },
      }),
    ]);
    const updated = await this.find(ref, undefined, user.id);
    await this.alertSupportTeam(
      updated,
      c.status === 'RESOLVED'
        ? 'A customer reopened a request'
        : 'A customer replied',
      text,
    );
    return this.view(updated, 'customer');
  }

  // ── Helpers ─────────────────────────────────────────────────────────────

  private async find(ref: string, merchantId?: string, customerId?: string) {
    const c = await this.prisma.supportCase.findUnique({
      where: { ref },
      include: caseInclude,
    });
    // Another store's case looks exactly like a missing one.
    if (
      !c ||
      (merchantId && c.merchantId !== merchantId) ||
      (customerId && c.customerId !== customerId)
    )
      throw new NotFoundException('Case not found');
    return c;
  }

  /** The store's own part of an order: its sub-order ref, or the order ref if the store is in it. */
  private async storeSubOrder(merchantId: string, ref: string) {
    const mo = await this.prisma.merchantOrder.findFirst({
      where: {
        merchantId,
        OR: [{ ref }, { order: { ref } }],
      },
      select: { id: true },
    });
    if (!mo)
      throw new BadRequestException({
        code: 'ORDER_NOT_FOUND',
        message: `${ref} isn’t one of your store’s orders. Check the reference, or leave it empty.`,
      });
    return mo.id;
  }

  private view(c: CaseRow, side: 'store' | 'customer' | 'staff') {
    const who = c.merchant?.name ?? 'customer';
    return {
      ref: c.ref,
      topic: c.topic,
      topicLabel: TOPIC_LABEL[c.topic],
      subject: c.subject,
      status: c.status,
      createdAt: c.createdAt,
      lastMessageAt: c.lastMessageAt,
      resolvedAt: c.resolvedAt,
      resolutionNote: c.resolutionNote,
      openedBy: firstName(c.openedBy.name),
      order: c.merchantOrder
        ? {
            ref: c.merchantOrder.ref,
            fulfilmentStatus: c.merchantOrder.fulfilmentStatus,
            deliveryStatus: c.merchantOrder.deliveryStatus,
            paymentStatus: c.merchantOrder.order.paymentStatus,
            placedAt: c.merchantOrder.order.createdAt,
          }
        : null,
      ...(side === 'staff'
        ? {
            store: c.merchant
              ? {
                  slug: c.merchant.slug,
                  name: c.merchant.name,
                  status: c.merchant.status,
                }
              : null,
            customer: c.customer
              ? {
                  id: c.customer.id,
                  name: c.customer.name,
                  email: c.customer.email,
                }
              : null,
          }
        : {}),
      messages: c.messages.map((m) => ({
        id: m.id,
        fromStaff: m.fromStaff,
        // Stores see "Ada · WakaTrade support"; support sees the full name.
        author: m.fromStaff
          ? side === 'staff'
            ? m.author.name
            : `${firstName(m.author.name)} · WakaTrade support`
          : side === 'staff'
            ? `${m.author.name} · ${who}`
            : m.author.name,
        body: m.body,
        at: m.createdAt,
      })),
    };
  }

  private webUrl() {
    return this.config.get('WEB_URL', { infer: true });
  }

  private async alertSupportTeam(c: CaseRow, headline: string, text: string) {
    const to = this.config.get('SUPPORT_EMAIL', { infer: true });
    if (!to) return;
    await this.mail(
      to,
      `[${c.ref}] ${headline}: ${c.subject}`,
      `${headline} — ${c.merchant ? TOPIC_LABEL[c.topic] : 'Customer'}${c.merchantOrder ? ` · order ${c.merchantOrder.ref}` : ''}\n\n${text}\n\nAnswer it in the admin portal:\n${this.webUrl()}/admin/support/${c.ref}`,
      'support_case',
    );
  }

  private async mail(
    to: string | null,
    subject: string,
    text: string,
    kind: string,
  ) {
    if (!to) return;
    try {
      await this.email.send({ to, subject, text, kind });
    } catch (e) {
      this.logger.warn(`Support email (${kind}) not sent: ${String(e)}`);
    }
  }
}
