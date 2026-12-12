import {
  BadRequestException,
  Controller,
  Get,
  NotFoundException,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';
import { PaymentAttemptStatus, PaymentStatus, Prisma } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { AuthGuard, Roles } from '../auth/guards';
import { CheckoutService, orderInclude } from '../checkout/checkout.service';
import { kobo } from '../common/money';
import { PrismaService } from '../prisma/prisma.service';

const ORDER_REF = /^WT-\d{6}-[A-Z0-9]{4,8}$/;
const SUB_REF = /^(WT-\d{6}-[A-Z0-9]{4,8})-[A-Z]$/;
const PAGE_SIZE = 50;

class PageQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  page?: number;
}

class OrdersQuery extends PageQuery {
  /** Order or sub-order ref, customer name, phone or email. */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(80)
  q?: string;

  @IsOptional()
  @IsEnum(PaymentStatus)
  payment?: PaymentStatus;
}

class PaymentsQuery extends PageQuery {
  @IsOptional()
  @IsIn([...Object.values(PaymentAttemptStatus), 'PROBLEMS'])
  status?: PaymentAttemptStatus | 'PROBLEMS';

  /** Payment reference or order ref. */
  @IsOptional()
  @IsString()
  @MaxLength(80)
  q?: string;
}

/** Nigerian numbers in any common form, as stored (+234…). */
function asPhone(q: string): string | null {
  const d = q.replace(/[\s()-]/g, '');
  if (/^\+234\d{10}$/.test(d)) return d;
  if (/^234\d{10}$/.test(d)) return `+${d}`;
  if (/^0\d{10}$/.test(d)) return `+234${d.slice(1)}`;
  return null;
}

/**
 * Admin → Orders: find any order and see everything about it (PRD §9: order
 * lookup, payment status, refunds). Support agents may look orders up too.
 */
@Controller('admin/orders')
@UseGuards(AuthGuard)
@Roles('ADMIN', 'SUPPORT')
export class AdminOrdersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly checkout: CheckoutService,
  ) {}

  @Get()
  async list(@Query() q: OrdersQuery) {
    const page = q.page ?? 1;
    const text = q.q?.toUpperCase() ?? '';
    const sub = SUB_REF.exec(text);
    const phone = q.q ? asPhone(q.q) : null;
    const where: Prisma.OrderWhereInput = {
      ...(q.payment ? { paymentStatus: q.payment } : {}),
      ...(q.q
        ? ORDER_REF.test(text)
          ? { ref: text }
          : sub
            ? { ref: sub[1] }
            : phone
              ? { contactPhone: phone }
              : {
                  OR: [
                    { contactName: { contains: q.q, mode: 'insensitive' } },
                    { customer: { email: { equals: q.q.toLowerCase() } } },
                    { ref: { contains: text } },
                  ],
                }
        : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.order.count({ where }),
      this.prisma.order.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
        include: {
          merchantOrders: {
            orderBy: { ref: 'asc' },
            select: {
              ref: true,
              fulfilmentStatus: true,
              merchant: { select: { name: true } },
            },
          },
        },
      }),
    ]);
    return {
      total,
      page,
      pageSize: PAGE_SIZE,
      items: rows.map((o) => ({
        ref: o.ref,
        createdAt: o.createdAt,
        channel: o.channel,
        customer: o.contactName,
        phone: o.contactPhone,
        state: o.addressState,
        paymentStatus: o.paymentStatus,
        grandTotalKobo: kobo(o.grandTotalKobo),
        stores: o.merchantOrders.map((mo) => ({
          ref: mo.ref,
          name: mo.merchant.name,
          fulfilmentStatus: mo.fulfilmentStatus,
        })),
      })),
    };
  }

  @Get(':ref')
  async detail(@Param('ref') raw: string) {
    const ref = raw.toUpperCase();
    const parent = SUB_REF.exec(ref)?.[1] ?? ref;
    if (!ORDER_REF.test(parent))
      throw new BadRequestException('Invalid order reference');
    const o = await this.prisma.order.findUnique({
      where: { ref: parent },
      include: {
        ...orderInclude,
        customer: {
          select: {
            id: true,
            name: true,
            email: true,
            phone: true,
            blockedAt: true,
          },
        },
        payments: { orderBy: { createdAt: 'asc' } },
        events: { orderBy: { seq: 'asc' }, take: 300 },
      },
    });
    if (!o) throw new NotFoundException('Order not found');
    const moIds = o.merchantOrders.map((m) => m.id);
    const refs = o.payments.map((p) => p.reference);
    const [ledger, webhooks] = await Promise.all([
      this.prisma.ledgerEntry.findMany({
        where: { merchantOrderId: { in: moIds } },
        orderBy: { createdAt: 'asc' },
      }),
      refs.length
        ? this.prisma.$queryRaw<
            {
              eventId: string;
              receivedAt: Date;
              processedAt: Date | null;
              error: string | null;
              event: string | null;
            }[]
          >`
            SELECT "eventId", "receivedAt", "processedAt", error, payload->>'event' AS event
            FROM "PaymentWebhookEvent"
            WHERE payload->'data'->>'reference' = ANY(${refs}::text[])
            ORDER BY "receivedAt"
            LIMIT 50`
        : [],
    ]);
    const subRef = new Map(o.merchantOrders.map((m) => [m.id, m.ref]));
    return {
      ...this.checkout.view(o),
      customer: o.customer
        ? {
            ...o.customer,
            blocked: !!o.customer.blockedAt,
            blockedAt: undefined,
          }
        : null,
      payments: o.payments.map((p) => ({
        reference: p.reference,
        provider: p.provider,
        amountKobo: kobo(p.amountKobo),
        status: p.status,
        createdAt: p.createdAt,
        confirmedAt: p.confirmedAt,
      })),
      webhooks,
      timeline: o.events.map((e) => ({
        at: e.createdAt,
        subOrderRef: e.merchantOrderId
          ? (subRef.get(e.merchantOrderId) ?? null)
          : null,
        field: e.field,
        from: e.fromStatus,
        to: e.toStatus,
        actor: e.actorType,
        note: e.note,
      })),
      ledger: ledger.map((l) => ({
        subOrderRef: l.merchantOrderId
          ? (subRef.get(l.merchantOrderId) ?? null)
          : null,
        type: l.type,
        amountKobo: kobo(l.amountKobo),
        status: l.status,
        description: l.description,
        createdAt: l.createdAt,
      })),
    };
  }
}

/** Admin → Payments: every payment attempt, and the ones that need a look. */
@Controller('admin/payments')
@UseGuards(AuthGuard)
@Roles('ADMIN')
export class AdminPaymentsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list(@Query() q: PaymentsQuery) {
    const page = q.page ?? 1;
    const text = q.q?.trim();
    const where: Prisma.PaymentWhereInput = {
      ...(q.status && q.status !== 'PROBLEMS' ? { status: q.status } : {}),
      ...(q.status === 'PROBLEMS'
        ? { order: { paymentStatus: 'LATE_PAYMENT_REVIEW' } }
        : {}),
      ...(text
        ? {
            OR: [{ reference: text }, { order: { ref: text.toUpperCase() } }],
          }
        : {}),
    };
    const [total, rows, counts, failedWebhooks, lateReview] = await Promise.all(
      [
        this.prisma.payment.count({ where }),
        this.prisma.payment.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip: (page - 1) * PAGE_SIZE,
          take: PAGE_SIZE,
          include: {
            order: {
              select: { ref: true, contactName: true, paymentStatus: true },
            },
          },
        }),
        this.prisma.payment.groupBy({ by: ['status'], _count: true }),
        this.prisma.paymentWebhookEvent.findMany({
          where: { processedAt: null, error: { not: null } },
          orderBy: { receivedAt: 'desc' },
          take: 20,
          select: {
            provider: true,
            eventId: true,
            receivedAt: true,
            error: true,
          },
        }),
        this.prisma.order.count({
          where: { paymentStatus: 'LATE_PAYMENT_REVIEW' },
        }),
      ],
    );
    return {
      total,
      page,
      pageSize: PAGE_SIZE,
      counts: {
        ...Object.fromEntries(counts.map((c) => [c.status, c._count])),
        LATE_PAYMENT_REVIEW: lateReview,
      },
      failedWebhooks,
      items: rows.map((p) => ({
        reference: p.reference,
        provider: p.provider,
        amountKobo: kobo(p.amountKobo),
        status: p.status,
        createdAt: p.createdAt,
        confirmedAt: p.confirmedAt,
        orderRef: p.order.ref,
        customer: p.order.contactName,
        orderPaymentStatus: p.order.paymentStatus,
      })),
    };
  }
}
