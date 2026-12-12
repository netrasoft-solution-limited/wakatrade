import {
  BadRequestException,
  Controller,
  Get,
  Header,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { IsOptional, Matches } from 'class-validator';
import type { Response } from 'express';
import { AuthGuard, CurrentUser, Roles } from '../auth/guards';
import type { AuthUser } from '../auth/session.service';
import { storeFor } from '../auth/store-access';
import { kobo } from '../common/money';
import { PrismaService } from '../prisma/prisma.service';

class RangeQuery {
  @IsOptional()
  @Matches(/^[a-z0-9-]{2,60}$/)
  store?: string;

  /** First Lagos day, YYYY-MM-DD. */
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  from!: string;

  /** Last Lagos day, YYYY-MM-DD (inclusive). */
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  to!: string;
}

const DAY_MS = 86_400_000;
const MAX_DAYS = 366;
type Grain = 'day' | 'week' | 'month';

/** Lagos is UTC+1 with no daylight saving, so a Lagos day is a fixed UTC window. */
function range(from: string, to: string) {
  const start = new Date(`${from}T00:00:00+01:00`);
  const end = new Date(new Date(`${to}T00:00:00+01:00`).getTime() + DAY_MS);
  if (
    Number.isNaN(start.getTime()) ||
    Number.isNaN(end.getTime()) ||
    end <= start
  )
    throw new BadRequestException(
      'Choose a start date on or before the end date.',
    );
  const days = Math.round((end.getTime() - start.getTime()) / DAY_MS);
  if (days > MAX_DAYS)
    throw new BadRequestException(
      `Choose a range of at most ${MAX_DAYS} days.`,
    );
  const grain: Grain = days <= 31 ? 'day' : days <= 120 ? 'week' : 'month';
  // The same length immediately before, for comparisons.
  const prevStart = new Date(start.getTime() - days * DAY_MS);
  return { start, end, days, grain, prevStart };
}

/** Paid sub-orders that count as sales (rejected and cancelled ones don't). */
const SOLD = Prisma.sql`o."paidAt" IS NOT NULL AND mo."fulfilmentStatus" NOT IN ('REJECTED', 'CANCELLED')`;
const LAGOS = (col: Prisma.Sql) =>
  Prisma.sql`(${col} AT TIME ZONE 'UTC' AT TIME ZONE 'Africa/Lagos')`;
const n = (v: bigint | number | null) => (v === null ? 0 : kobo(v));

/**
 * Seller Centre → Analytics (PRD §8.5): sales, earnings, products, where
 * customers are, channels, payment methods, new vs returning customers and
 * fulfilment performance for any date range, plus a CSV of every order line.
 * Built from order snapshots, so later catalogue edits don't rewrite history.
 */
@Controller('merchant/analytics')
@UseGuards(AuthGuard)
@Roles('MERCHANT')
export class MerchantAnalyticsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async report(@CurrentUser() user: AuthUser, @Query() q: RangeQuery) {
    const store = await storeFor(this.prisma, user, q.store);
    const r = range(q.from, q.to);
    const m = store.id;
    const inRange = Prisma.sql`o."paidAt" >= ${r.start} AND o."paidAt" < ${r.end}`;
    const bucket = Prisma.sql`to_char(date_trunc(${r.grain}, ${LAGOS(Prisma.sql`o."paidAt"`)}), 'YYYY-MM-DD')`;

    const totals = (start: Date, end: Date) => this.prisma.$queryRaw<
      {
        orders: number;
        units: number;
        sales: bigint;
        commission: bigint;
        delivery: bigint;
        discounts: bigint;
        customers: number;
      }[]
    >`
      SELECT COUNT(DISTINCT mo.id)::int AS orders,
             COALESCE(SUM(oi.qty), 0)::int AS units,
             COALESCE(SUM(oi.qty * oi."unitPriceKobo"), 0)::bigint AS sales,
             COALESCE(SUM(oi."commissionKobo"), 0)::bigint AS commission,
             COALESCE((SELECT SUM(x."deliveryFeeKobo") FROM "MerchantOrder" x JOIN "Order" xo ON xo.id = x."orderId"
                       WHERE x."merchantId" = ${m}::uuid AND xo."paidAt" >= ${start} AND xo."paidAt" < ${end}
                         AND x."fulfilmentStatus" NOT IN ('REJECTED', 'CANCELLED')), 0)::bigint AS delivery,
             COALESCE((SELECT SUM(x."discountKobo") FROM "MerchantOrder" x JOIN "Order" xo ON xo.id = x."orderId"
                       WHERE x."merchantId" = ${m}::uuid AND xo."paidAt" >= ${start} AND xo."paidAt" < ${end}
                         AND x."fulfilmentStatus" NOT IN ('REJECTED', 'CANCELLED')), 0)::bigint AS discounts,
             COUNT(DISTINCT o."customerId")::int AS customers
      FROM "MerchantOrder" mo JOIN "Order" o ON o.id = mo."orderId" JOIN "OrderItem" oi ON oi."merchantOrderId" = mo.id
      WHERE mo."merchantId" = ${m}::uuid AND ${SOLD} AND o."paidAt" >= ${start} AND o."paidAt" < ${end}`;

    const [
      now,
      before,
      series,
      products,
      states,
      channels,
      methods,
      customers,
      perf,
      reasons,
      delivery,
    ] = await Promise.all([
      totals(r.start, r.end),
      totals(r.prevStart, r.start),
      this.prisma.$queryRaw<
        { bucket: string; orders: number; sales: bigint }[]
      >`
        SELECT ${bucket} AS bucket, COUNT(DISTINCT mo.id)::int AS orders, SUM(oi.qty * oi."unitPriceKobo")::bigint AS sales
        FROM "MerchantOrder" mo JOIN "Order" o ON o.id = mo."orderId" JOIN "OrderItem" oi ON oi."merchantOrderId" = mo.id
        WHERE mo."merchantId" = ${m}::uuid AND ${SOLD} AND ${inRange}
        GROUP BY 1 ORDER BY 1`,
      this.prisma.$queryRaw<
        {
          productId: string;
          name: string;
          units: number;
          sales: bigint;
          orders: number;
        }[]
      >`
        SELECT v."productId", MAX(oi."productName") AS name, SUM(oi.qty)::int AS units,
               SUM(oi.qty * oi."unitPriceKobo")::bigint AS sales, COUNT(DISTINCT mo.id)::int AS orders
        FROM "MerchantOrder" mo JOIN "Order" o ON o.id = mo."orderId" JOIN "OrderItem" oi ON oi."merchantOrderId" = mo.id
        JOIN "Variant" v ON v.id = oi."variantId"
        WHERE mo."merchantId" = ${m}::uuid AND ${SOLD} AND ${inRange}
        GROUP BY v."productId" ORDER BY sales DESC LIMIT 100`,
      this.prisma.$queryRaw<{ state: string; orders: number; sales: bigint }[]>`
        SELECT o."addressState" AS state, COUNT(DISTINCT mo.id)::int AS orders, SUM(oi.qty * oi."unitPriceKobo")::bigint AS sales
        FROM "MerchantOrder" mo JOIN "Order" o ON o.id = mo."orderId" JOIN "OrderItem" oi ON oi."merchantOrderId" = mo.id
        WHERE mo."merchantId" = ${m}::uuid AND ${SOLD} AND ${inRange}
        GROUP BY 1 ORDER BY sales DESC`,
      this.prisma.$queryRaw<{ key: string; orders: number; sales: bigint }[]>`
        SELECT o.channel::text AS key, COUNT(DISTINCT mo.id)::int AS orders, SUM(oi.qty * oi."unitPriceKobo")::bigint AS sales
        FROM "MerchantOrder" mo JOIN "Order" o ON o.id = mo."orderId" JOIN "OrderItem" oi ON oi."merchantOrderId" = mo.id
        WHERE mo."merchantId" = ${m}::uuid AND ${SOLD} AND ${inRange}
        GROUP BY 1`,
      this.prisma.$queryRaw<{ key: string; orders: number; sales: bigint }[]>`
        SELECT o."paymentMethod"::text AS key, COUNT(DISTINCT mo.id)::int AS orders, SUM(oi.qty * oi."unitPriceKobo")::bigint AS sales
        FROM "MerchantOrder" mo JOIN "Order" o ON o.id = mo."orderId" JOIN "OrderItem" oi ON oi."merchantOrderId" = mo.id
        WHERE mo."merchantId" = ${m}::uuid AND ${SOLD} AND ${inRange}
        GROUP BY 1`,
      // New = first ever sale from this store falls inside the range.
      this.prisma.$queryRaw<
        { new: number; returning: number; returningSales: bigint }[]
      >`
        WITH firsts AS (
          SELECT o."customerId", MIN(o."paidAt") AS first_at
          FROM "MerchantOrder" mo JOIN "Order" o ON o.id = mo."orderId"
          WHERE mo."merchantId" = ${m}::uuid AND ${SOLD} AND o."customerId" IS NOT NULL
          GROUP BY 1
        ), here AS (
          SELECT o."customerId", SUM(oi.qty * oi."unitPriceKobo") AS sales
          FROM "MerchantOrder" mo JOIN "Order" o ON o.id = mo."orderId" JOIN "OrderItem" oi ON oi."merchantOrderId" = mo.id
          WHERE mo."merchantId" = ${m}::uuid AND ${SOLD} AND ${inRange} AND o."customerId" IS NOT NULL
          GROUP BY 1
        )
        SELECT COUNT(*) FILTER (WHERE f.first_at >= ${r.start})::int AS new,
               COUNT(*) FILTER (WHERE f.first_at < ${r.start})::int AS returning,
               COALESCE(SUM(h.sales) FILTER (WHERE f.first_at < ${r.start}), 0)::bigint AS "returningSales"
        FROM here h JOIN firsts f ON f."customerId" = h."customerId"`,
      // Every paid sub-order in the range, whatever happened to it.
      this.prisma.$queryRaw<
        {
          paid: number;
          accepted: number;
          rejected: number;
          timedOut: number;
          acceptMinutes: number | null;
        }[]
      >`
        SELECT COUNT(*)::int AS paid,
               COUNT(*) FILTER (WHERE mo."acceptedAt" IS NOT NULL)::int AS accepted,
               COUNT(*) FILTER (WHERE mo."fulfilmentStatus" = 'REJECTED')::int AS rejected,
               COUNT(*) FILTER (WHERE mo."cancelReason" = 'merchant_timeout')::int AS "timedOut",
               AVG(EXTRACT(EPOCH FROM (mo."acceptedAt" - o."paidAt")) / 60)::float AS "acceptMinutes"
        FROM "MerchantOrder" mo JOIN "Order" o ON o.id = mo."orderId"
        WHERE mo."merchantId" = ${m}::uuid AND o."paidAt" IS NOT NULL AND ${inRange}`,
      this.prisma.$queryRaw<{ reason: string; count: number }[]>`
        SELECT mo."rejectReason" AS reason, COUNT(*)::int AS count
        FROM "MerchantOrder" mo JOIN "Order" o ON o.id = mo."orderId"
        WHERE mo."merchantId" = ${m}::uuid AND mo."fulfilmentStatus" = 'REJECTED' AND ${inRange}
        GROUP BY 1 ORDER BY 2 DESC`,
      this.prisma.$queryRaw<
        { delivered: number; hours: number | null; failed: number }[]
      >`
        SELECT COUNT(*) FILTER (WHERE mo."deliveredAt" IS NOT NULL AND mo.method = 'DELIVERY')::int AS delivered,
               AVG(EXTRACT(EPOCH FROM (mo."deliveredAt" - d.at)) / 3600) FILTER (WHERE mo.method = 'DELIVERY')::float AS hours,
               COALESCE(SUM(f.n), 0)::int AS failed
        FROM "MerchantOrder" mo JOIN "Order" o ON o.id = mo."orderId"
        LEFT JOIN LATERAL (SELECT MIN(e."createdAt") AS at FROM "OrderEvent" e
                           WHERE e."merchantOrderId" = mo.id AND e.field = 'FULFILMENT' AND e."toStatus" = 'DISPATCHED') d ON true
        LEFT JOIN LATERAL (SELECT COUNT(*) AS n FROM "OrderEvent" e
                           WHERE e."merchantOrderId" = mo.id AND e.field = 'DELIVERY' AND e."toStatus" = 'FAILED_ATTEMPT') f ON true
        WHERE mo."merchantId" = ${m}::uuid AND o."paidAt" IS NOT NULL AND ${inRange}`,
    ]);

    const sum = (t: (typeof now)[number]) => {
      const sales = n(t.sales);
      const commission = n(t.commission);
      const deliveryFees = n(t.delivery);
      const discounts = n(t.discounts);
      return {
        salesKobo: sales,
        orders: t.orders,
        units: t.units,
        customers: t.customers,
        averageOrderKobo: t.orders ? Math.round(sales / t.orders) : 0,
        commissionKobo: commission,
        deliveryFeesKobo: deliveryFees,
        /** Store-funded promotions given to customers. */
        discountsKobo: discounts,
        /** What the store earns: items + delivery − WakaTrade commission. */
        earningsKobo: sales + deliveryFees - discounts - commission,
      };
    };
    const totalSales = n(now[0].sales);
    const share = (v: bigint) =>
      totalSales ? Math.round((n(v) / totalSales) * 1000) / 10 : 0;
    const p = perf[0];
    const c = customers[0];
    const d = delivery[0];

    return {
      range: { from: q.from, to: q.to, days: r.days, grain: r.grain },
      summary: sum(now[0]),
      previous: sum(before[0]),
      series: fillBuckets(r.start, r.end, r.grain).map((b) => {
        const row = series.find((x) => x.bucket === b);
        return {
          bucket: b,
          salesKobo: n(row?.sales ?? null),
          orders: row?.orders ?? 0,
        };
      }),
      products: products.map((x) => ({
        productId: x.productId,
        name: x.name,
        units: x.units,
        orders: x.orders,
        salesKobo: n(x.sales),
        sharePct: share(x.sales),
      })),
      states: states.map((x) => ({
        state: x.state,
        orders: x.orders,
        salesKobo: n(x.sales),
        sharePct: share(x.sales),
      })),
      channels: channels.map((x) => ({
        key: x.key,
        orders: x.orders,
        salesKobo: n(x.sales),
        sharePct: share(x.sales),
      })),
      paymentMethods: methods.map((x) => ({
        key: x.key,
        orders: x.orders,
        salesKobo: n(x.sales),
        sharePct: share(x.sales),
      })),
      customers: {
        new: c.new,
        returning: c.returning,
        returningSalesKobo: n(c.returningSales),
        returningSharePct: share(c.returningSales),
      },
      fulfilment: {
        paidOrders: p.paid,
        accepted: p.accepted,
        acceptanceRatePct: p.paid
          ? Math.round((p.accepted / p.paid) * 100)
          : null,
        averageMinutesToAccept:
          p.acceptMinutes === null ? null : Math.round(p.acceptMinutes),
        rejected: p.rejected,
        rejectReasons: reasons.map((x) => ({
          reason: x.reason ?? 'other',
          count: x.count,
        })),
        missedDeadline: p.timedOut,
        delivered: d.delivered,
        averageHoursToDeliver:
          d.hours === null ? null : Math.round(d.hours * 10) / 10,
        failedAttempts: d.failed,
      },
    };
  }

  /** Every order line in the range, for a spreadsheet or an accountant. */
  @Get('export.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  async export(
    @CurrentUser() user: AuthUser,
    @Query() q: RangeQuery,
    @Res({ passthrough: true }) res: Response,
  ) {
    const store = await storeFor(this.prisma, user, q.store);
    const r = range(q.from, q.to);
    const rows = await this.prisma.$queryRaw<
      {
        paidAt: Date;
        ref: string;
        status: string;
        channel: string;
        method: string;
        payment: string;
        state: string;
        area: string;
        customer: string;
        product: string;
        variant: string;
        sku: string;
        qty: number;
        unit: bigint;
        commission: bigint;
        discount: bigint;
      }[]
    >`
      SELECT o."paidAt", mo.ref, mo."fulfilmentStatus"::text AS status, o.channel::text AS channel, mo.method::text AS method,
             o."paymentMethod"::text AS payment, o."addressState" AS state, o."addressArea" AS area,
             split_part(o."contactName", ' ', 1) AS customer, oi."productName" AS product, oi."variantName" AS variant,
             oi.sku, oi.qty, oi."unitPriceKobo" AS unit, oi."commissionKobo" AS commission, oi."discountKobo" AS discount
      FROM "MerchantOrder" mo JOIN "Order" o ON o.id = mo."orderId" JOIN "OrderItem" oi ON oi."merchantOrderId" = mo.id
      WHERE mo."merchantId" = ${store.id}::uuid AND o."paidAt" IS NOT NULL
        AND o."paidAt" >= ${r.start} AND o."paidAt" < ${r.end}
      ORDER BY o."paidAt", mo.ref, oi."productName"`;

    const naira = (k: bigint | number) => (Number(k) / 100).toFixed(2);
    const lagos = (d: Date) =>
      new Date(d.getTime() + 3_600_000)
        .toISOString()
        .replace('T', ' ')
        .slice(0, 16);
    const header = [
      'Paid at (Lagos)',
      'Order',
      'Status',
      'Channel',
      'Fulfilment',
      'Payment',
      'State',
      'Area',
      'Customer',
      'Product',
      'Option',
      'SKU',
      'Qty',
      'Unit price (NGN)',
      'Line total (NGN)',
      'Promotion discount (NGN)',
      'Commission (NGN)',
      'You earn on line (NGN)',
    ];
    const lines = rows.map((x) => {
      const line = BigInt(x.qty) * x.unit;
      return [
        lagos(x.paidAt),
        x.ref,
        x.status,
        x.channel,
        x.method,
        x.payment,
        x.state,
        x.area,
        x.customer,
        x.product,
        x.variant,
        x.sku,
        String(x.qty),
        naira(x.unit),
        naira(line),
        naira(x.discount),
        naira(x.commission),
        naira(line - x.discount - x.commission),
      ];
    });
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="wakatrade-${store.slug}-${q.from}-to-${q.to}.csv"`,
    );
    // BOM so Excel reads ₦ and accents correctly; cells starting with = + - @ are neutralised.
    return (
      '﻿' +
      [header, ...lines]
        .map((cells) => cells.map(csvCell).join(','))
        .join('\r\n') +
      '\r\n'
    );
  }
}

function csvCell(v: string) {
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** Every bucket key in the range (so empty days/weeks/months show as zero). */
function fillBuckets(start: Date, end: Date, grain: Grain): string[] {
  const keys: string[] = [];
  // Work in Lagos calendar dates.
  const lagosDate = (d: Date) => new Date(d.getTime() + 3_600_000);
  const cur = lagosDate(start);
  const last = lagosDate(new Date(end.getTime() - 1));
  if (grain === 'week')
    cur.setUTCDate(cur.getUTCDate() - ((cur.getUTCDay() + 6) % 7)); // Monday
  if (grain === 'month') cur.setUTCDate(1);
  while (cur <= last) {
    keys.push(cur.toISOString().slice(0, 10));
    if (grain === 'day') cur.setUTCDate(cur.getUTCDate() + 1);
    else if (grain === 'week') cur.setUTCDate(cur.getUTCDate() + 7);
    else cur.setUTCMonth(cur.getUTCMonth() + 1);
  }
  return keys;
}
