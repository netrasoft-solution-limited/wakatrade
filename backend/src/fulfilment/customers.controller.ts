import {
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { AuthGuard, CurrentUser, Roles } from '../auth/guards';
import type { AuthUser } from '../auth/session.service';
import { storeFor } from '../auth/store-access';
import { kobo } from '../common/money';
import { PrismaService } from '../prisma/prisma.service';

const SORTS = ['recent', 'spend', 'orders'] as const;
type Sort = (typeof SORTS)[number];

class CustomersQuery {
  @IsOptional()
  @Matches(/^[a-z0-9-]{2,60}$/)
  store?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  q?: string;

  @IsOptional()
  @IsIn(SORTS)
  sort?: Sort;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  page?: number;
}

type Row = {
  customerId: string;
  name: string;
  state: string;
  area: string;
  phone: string | null;
  orders: number;
  spent: bigint;
  firstAt: Date;
  lastAt: Date;
  whatsapp: number;
  total: bigint;
};

const PAGE_SIZE = 50;

/**
 * One row per customer who has paid this store, built from that store's own
 * orders only. Spend and order counts leave out rejected and cancelled
 * sub-orders. The phone appears only once the store has accepted one of the
 * customer's orders (same rule as the order page), and never the full address.
 */
const customerRows = (merchantId: string) => Prisma.sql`
  WITH mine AS (
    SELECT o."customerId", o."paidAt", o.channel, o."contactName", o."contactPhone",
           o."addressState", o."addressArea", mo."acceptedAt",
           mo."fulfilmentStatus" NOT IN ('REJECTED', 'CANCELLED') AS counts,
           (SELECT COALESCE(SUM(oi.qty * oi."unitPriceKobo"), 0) FROM "OrderItem" oi WHERE oi."merchantOrderId" = mo.id)
             + mo."deliveryFeeKobo" - mo."discountKobo" AS total
    FROM "MerchantOrder" mo
    JOIN "Order" o ON o.id = mo."orderId"
    WHERE mo."merchantId" = ${merchantId}::uuid AND o."paidAt" IS NOT NULL AND o."customerId" IS NOT NULL
  )
  SELECT "customerId",
         (array_agg("contactName" ORDER BY "paidAt" DESC))[1] AS name,
         (array_agg("addressState" ORDER BY "paidAt" DESC))[1] AS state,
         (array_agg("addressArea" ORDER BY "paidAt" DESC))[1] AS area,
         (array_agg("contactPhone" ORDER BY "paidAt" DESC) FILTER (WHERE "acceptedAt" IS NOT NULL))[1] AS phone,
         COUNT(*) FILTER (WHERE counts)::int AS orders,
         COALESCE(SUM(total) FILTER (WHERE counts), 0)::bigint AS spent,
         MIN("paidAt") AS "firstAt",
         MAX("paidAt") AS "lastAt",
         COUNT(*) FILTER (WHERE channel = 'WHATSAPP')::int AS whatsapp
  FROM mine
  GROUP BY "customerId"`;

const view = (r: Row) => ({
  id: r.customerId,
  name: r.name,
  state: r.state,
  area: r.area,
  phone: r.phone,
  orders: r.orders,
  spentKobo: kobo(r.spent),
  averageOrderKobo: r.orders ? Math.round(kobo(r.spent) / r.orders) : 0,
  firstOrderAt: r.firstAt,
  lastOrderAt: r.lastAt,
  ordersOnWhatsApp: r.whatsapp,
});

/** Seller Centre → Customers (PRD §8.5). */
@Controller('merchant/customers')
@UseGuards(AuthGuard)
@Roles('MERCHANT')
export class MerchantCustomersController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list(@CurrentUser() user: AuthUser, @Query() q: CustomersQuery) {
    const store = await storeFor(this.prisma, user, q.store);
    const page = q.page ?? 1;
    const order: Record<Sort, Prisma.Sql> = {
      recent: Prisma.sql`"lastAt" DESC`,
      spend: Prisma.sql`spent DESC, "lastAt" DESC`,
      orders: Prisma.sql`orders DESC, "lastAt" DESC`,
    };
    const term = q.q?.trim();
    const search = term
      ? Prisma.sql`WHERE name ILIKE ${`%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`}`
      : Prisma.empty;

    const [rows, summary] = await Promise.all([
      this.prisma.$queryRaw<Row[]>`
        SELECT *, COUNT(*) OVER () AS total FROM (${customerRows(store.id)}) c
        ${search}
        ORDER BY ${order[q.sort ?? 'recent']}, "customerId"
        LIMIT ${PAGE_SIZE} OFFSET ${(page - 1) * PAGE_SIZE}`,
      this.prisma.$queryRaw<
        { customers: number; repeat: number; recent: number }[]
      >`
        SELECT COUNT(*)::int AS customers,
               COUNT(*) FILTER (WHERE orders > 1)::int AS repeat,
               COUNT(*) FILTER (WHERE "firstAt" >= now() - interval '30 days')::int AS recent
        FROM (${customerRows(store.id)}) c`,
    ]);
    const s = summary[0];
    return {
      summary: {
        customers: s.customers,
        repeatCustomers: s.repeat,
        repeatRate: s.customers
          ? Math.round((s.repeat / s.customers) * 100)
          : 0,
        newLast30Days: s.recent,
      },
      page,
      pageSize: PAGE_SIZE,
      total: rows.length ? Number(rows[0].total) : 0,
      items: rows.map(view),
    };
  }

  /** One customer's history with this store only. */
  @Get(':id')
  async detail(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Query() q: CustomersQuery,
  ) {
    const store = await storeFor(this.prisma, user, q.store);
    const [row] = await this.prisma.$queryRaw<Row[]>`
      SELECT *, 1::bigint AS total FROM (${customerRows(store.id)}) c WHERE "customerId" = ${id}::uuid`;
    // Same answer for "not this store's customer" and "no such customer".
    if (!row) throw new NotFoundException('Customer not found');

    const orders = await this.prisma.merchantOrder.findMany({
      where: {
        merchantId: store.id,
        order: { customerId: id, paidAt: { not: null } },
      },
      orderBy: { order: { paidAt: 'desc' } },
      take: 100,
      include: {
        order: { select: { paidAt: true, channel: true } },
        items: {
          select: {
            productName: true,
            variantName: true,
            qty: true,
            unitPriceKobo: true,
          },
        },
      },
    });
    const products = new Map<string, number>();
    for (const o of orders)
      if (!['REJECTED', 'CANCELLED'].includes(o.fulfilmentStatus))
        for (const i of o.items)
          products.set(
            i.productName,
            (products.get(i.productName) ?? 0) + i.qty,
          );

    return {
      ...view(row),
      favouriteProducts: [...products.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([name, units]) => ({ name, units })),
      /** This customer's orders with the store, newest first. */
      history: orders.map((o) => ({
        ref: o.ref,
        paidAt: o.order.paidAt,
        channel: o.order.channel,
        fulfilmentStatus: o.fulfilmentStatus,
        items: o.items.map((i) => ({
          name: i.productName,
          variant: i.variantName,
          qty: i.qty,
        })),
        totalKobo: kobo(
          o.items.reduce((s, i) => s + i.unitPriceKobo * BigInt(i.qty), 0n) +
            o.deliveryFeeKobo -
            o.discountKobo,
        ),
      })),
    };
  }
}
