import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { IsIn, IsOptional, IsString, Matches } from 'class-validator';
import { AuthGuard, CurrentUser, Roles } from '../auth/guards';
import type { AuthUser } from '../auth/session.service';
import { storeFor } from '../auth/store-access';
import { kobo } from '../common/money';
import { PrismaService } from '../prisma/prisma.service';

const PERIODS = { today: 1, '7d': 7, '30d': 30 } as const;
type Period = keyof typeof PERIODS;

class OverviewQuery {
  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9-]{2,60}$/)
  store?: string;

  @IsOptional()
  @IsIn(Object.keys(PERIODS))
  period?: Period;
}

/** Lagos is UTC+1 all year (no daylight saving). */
const LAGOS_OFFSET_MS = 3_600_000;
const DAY_MS = 86_400_000;

/** "2026-12-12" for the Lagos calendar day `daysAgo` days before today. */
function lagosDay(daysAgo: number, now = Date.now()): string {
  return new Date(now + LAGOS_OFFSET_MS - daysAgo * DAY_MS)
    .toISOString()
    .slice(0, 10);
}

/** UTC instant of Lagos midnight starting `daysAgo` days before today. */
function lagosMidnight(daysAgo: number, now = Date.now()): Date {
  return new Date(`${lagosDay(daysAgo, now)}T00:00:00+01:00`);
}

type DayRow = { day: string; orders: number; units: number; sales: bigint };

/** What counts as a sale: a paid sub-order that wasn't rejected or cancelled. */
const SOLD = Prisma.sql`o."paidAt" IS NOT NULL AND mo."fulfilmentStatus" NOT IN ('REJECTED', 'CANCELLED')`;

/**
 * Seller Centre home (PRD §8.5): what needs doing now, and how the store is
 * selling. Figures come from order snapshots, so later price edits don't
 * rewrite history. Days are Lagos calendar days.
 */
@Controller('merchant/overview')
@UseGuards(AuthGuard)
@Roles('MERCHANT')
export class MerchantOverviewController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async overview(@CurrentUser() user: AuthUser, @Query() q: OverviewQuery) {
    const store = await storeFor(this.prisma, user, q.store);
    const period: Period = q.period ?? '7d';
    const days = PERIODS[period];
    // The chart always shows at least a week; comparisons need the period before too.
    const chartDays = Math.max(days, 7);
    const span = Math.max(chartDays, days * 2);
    const since = lagosMidnight(span - 1);
    const merchantId = store.id;

    const [daily, top, attention, listings, lowStock, recent, balances] =
      await Promise.all([
        this.prisma.$queryRaw<DayRow[]>`
          SELECT to_char((o."paidAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Africa/Lagos')::date, 'YYYY-MM-DD') AS day,
                 COUNT(DISTINCT mo.id)::int AS orders,
                 COALESCE(SUM(oi.qty), 0)::int AS units,
                 COALESCE(SUM(oi.qty * oi."unitPriceKobo"), 0)::bigint AS sales
          FROM "MerchantOrder" mo
          JOIN "Order" o ON o.id = mo."orderId"
          JOIN "OrderItem" oi ON oi."merchantOrderId" = mo.id
          WHERE mo."merchantId" = ${merchantId}::uuid AND ${SOLD} AND o."paidAt" >= ${since}
          GROUP BY 1`,
        this.prisma.$queryRaw<
          { productId: string; name: string; units: number; sales: bigint }[]
        >`
          SELECT v."productId", MAX(oi."productName") AS name,
                 SUM(oi.qty)::int AS units, SUM(oi.qty * oi."unitPriceKobo")::bigint AS sales
          FROM "MerchantOrder" mo
          JOIN "Order" o ON o.id = mo."orderId"
          JOIN "OrderItem" oi ON oi."merchantOrderId" = mo.id
          JOIN "Variant" v ON v.id = oi."variantId"
          WHERE mo."merchantId" = ${merchantId}::uuid AND ${SOLD} AND o."paidAt" >= ${lagosMidnight(days - 1)}
          GROUP BY v."productId"
          ORDER BY sales DESC
          LIMIT 5`,
        this.attention(merchantId),
        this.prisma.product.groupBy({
          by: ['status'],
          where: { merchantId },
          _count: true,
        }),
        this.prisma.$queryRaw<
          {
            productId: string;
            product: string;
            variant: string;
            stock: number;
            lowStockAt: number;
          }[]
        >`
          SELECT p.id AS "productId", p.name AS product, v.name AS variant, v.stock, p."lowStockAt"
          FROM "Variant" v JOIN "Product" p ON p.id = v."productId"
          WHERE p."merchantId" = ${merchantId}::uuid AND p.status = 'PUBLISHED'
            AND v."archivedAt" IS NULL AND v.stock <= p."lowStockAt"
          ORDER BY v.stock ASC, p.name
          LIMIT 6`,
        this.prisma.merchantOrder.findMany({
          where: { merchantId, order: { paidAt: { not: null } } },
          orderBy: { order: { paidAt: 'desc' } },
          take: 5,
          include: {
            order: { select: { paidAt: true, contactName: true } },
            items: { select: { qty: true, unitPriceKobo: true } },
          },
        }),
        this.prisma.ledgerEntry.groupBy({
          by: ['status'],
          where: { merchantId },
          _sum: { amountKobo: true },
        }),
      ]);

    const byDay = new Map(daily.map((d) => [d.day, d]));
    const total = (from: number, to: number) => {
      // Sums Lagos days `from`..`to` days ago (inclusive).
      let sales = 0;
      let orders = 0;
      let units = 0;
      for (let i = from; i <= to; i++) {
        const d = byDay.get(lagosDay(i));
        if (!d) continue;
        sales += kobo(d.sales);
        orders += d.orders;
        units += d.units;
      }
      return { salesKobo: sales, orders, units };
    };
    const current = total(0, days - 1);
    const previous = total(days, days * 2 - 1);
    const avg = (t: typeof current) =>
      t.orders ? Math.round(t.salesKobo / t.orders) : 0;
    const balance = (s: string) =>
      kobo(balances.find((b) => b.status === s)?._sum.amountKobo ?? 0n);
    const count = (s: string) =>
      listings.find((l) => l.status === s)?._count ?? 0;

    return {
      store: { slug: store.slug, name: store.name, status: store.status },
      period,
      sales: {
        ...current,
        averageOrderKobo: avg(current),
        previous: { ...previous, averageOrderKobo: avg(previous) },
      },
      daily: Array.from({ length: chartDays }, (_, k) => {
        const day = lagosDay(chartDays - 1 - k);
        const d = byDay.get(day);
        return {
          day,
          salesKobo: d ? kobo(d.sales) : 0,
          orders: d?.orders ?? 0,
        };
      }),
      topProducts: top.map((t) => ({
        productId: t.productId,
        name: t.name,
        units: t.units,
        salesKobo: kobo(t.sales),
      })),
      attention: {
        ...attention,
        lowStock: lowStock,
      },
      listings: {
        published: count('PUBLISHED'),
        inReview: count('PENDING_REVIEW'),
        drafts: count('DRAFT'),
        rejected: count('REJECTED'),
      },
      balances: {
        pendingKobo: balance('PENDING'),
        readyKobo: balance('READY'),
        paidOutKobo: balance('PAID_OUT'),
      },
      recentOrders: recent.map((mo) => ({
        ref: mo.ref,
        paidAt: mo.order.paidAt,
        customer: mo.order.contactName.split(' ')[0],
        fulfilmentStatus: mo.fulfilmentStatus,
        deliveryStatus: mo.deliveryStatus,
        totalKobo: kobo(
          mo.items.reduce((s, i) => s + i.unitPriceKobo * BigInt(i.qty), 0n) +
            mo.deliveryFeeKobo -
            mo.discountKobo,
        ),
      })),
    };
  }

  /** Paid orders waiting on the merchant. */
  private async attention(merchantId: string) {
    const paid = { merchantId, order: { paidAt: { not: null } } } as const;
    const [toAccept, nextDeadline, toShip, readyForPickup, failedDelivery] =
      await Promise.all([
        this.prisma.merchantOrder.count({
          where: { ...paid, fulfilmentStatus: 'PENDING_ACCEPTANCE' },
        }),
        this.prisma.merchantOrder.findFirst({
          where: { ...paid, fulfilmentStatus: 'PENDING_ACCEPTANCE' },
          orderBy: { acceptBy: 'asc' },
          select: { ref: true, acceptBy: true },
        }),
        this.prisma.merchantOrder.count({
          where: {
            ...paid,
            method: 'DELIVERY',
            fulfilmentStatus: { in: ['ACCEPTED', 'PREPARING'] },
          },
        }),
        this.prisma.merchantOrder.count({
          where: {
            ...paid,
            method: 'PICKUP',
            fulfilmentStatus: {
              in: ['ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP'],
            },
          },
        }),
        this.prisma.merchantOrder.count({
          where: { ...paid, deliveryStatus: 'FAILED_ATTEMPT', closedAt: null },
        }),
      ]);
    return {
      toAccept,
      nextAcceptBy: nextDeadline?.acceptBy ?? null,
      nextAcceptRef: nextDeadline?.ref ?? null,
      toShip,
      readyForPickup,
      failedDelivery,
    };
  }
}
