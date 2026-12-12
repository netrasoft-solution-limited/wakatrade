import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { AuthGuard, CurrentUser, Roles } from '../auth/guards';
import type { AuthUser } from '../auth/session.service';
import { storeFor } from '../auth/store-access';
import { kobo } from '../common/money';
import { PrismaService } from '../prisma/prisma.service';
import { availableActions, customerRevealed } from './transitions';

const TABS = [
  'dispatch',
  'transit',
  'problems',
  'pickup',
  'delivered',
] as const;
type Tab = (typeof TABS)[number];

class ShipmentsQuery {
  @IsOptional()
  @Matches(/^[a-z0-9-]{2,60}$/)
  store?: string;

  @IsOptional()
  @IsIn(TABS)
  tab?: Tab;

  /** Order ref, tracking number, courier or customer name. */
  @IsOptional()
  @IsString()
  @MaxLength(60)
  q?: string;
}

const DAY_MS = 86_400_000;
const PROBLEM_STATUSES = [
  'FAILED_ATTEMPT',
  'RETURNED_TO_SENDER',
  'LOST',
] as const;
/** Actions that belong on the shipments screen (accept/reject live on Orders). */
const SHIPPING_ACTIONS = [
  'prepare',
  'ready',
  'dispatch',
  'deliver',
  'failed_attempt',
  'retry_delivery',
];

/** Which paid sub-orders each tab holds. */
function tabWhere(
  tab: Tab,
  merchantId: string,
): Prisma.MerchantOrderWhereInput {
  const paid = { merchantId, order: { paidAt: { not: null } } };
  switch (tab) {
    case 'dispatch':
      return {
        ...paid,
        method: 'DELIVERY',
        fulfilmentStatus: { in: ['ACCEPTED', 'PREPARING'] },
      };
    case 'transit':
      return {
        ...paid,
        fulfilmentStatus: 'DISPATCHED',
        deliveryStatus: { notIn: [...PROBLEM_STATUSES] },
      };
    case 'problems':
      return {
        ...paid,
        method: 'DELIVERY',
        deliveryStatus: { in: [...PROBLEM_STATUSES] },
        fulfilmentStatus: { notIn: ['DELIVERED', 'COMPLETED'] },
      };
    case 'pickup':
      return {
        ...paid,
        method: 'PICKUP',
        fulfilmentStatus: { in: ['ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP'] },
      };
    case 'delivered':
      return {
        ...paid,
        fulfilmentStatus: { in: ['DELIVERED', 'COMPLETED'] },
        deliveredAt: { gte: new Date(Date.now() - 30 * DAY_MS) },
      };
  }
}

const include = {
  order: {
    select: {
      paidAt: true,
      contactName: true,
      contactPhone: true,
      addressState: true,
      addressArea: true,
    },
  },
  items: { select: { qty: true, unitPriceKobo: true } },
  events: {
    where: {
      OR: [
        { field: 'FULFILMENT', toStatus: 'DISPATCHED' },
        { field: 'DELIVERY', toStatus: 'FAILED_ATTEMPT' },
      ],
    },
    orderBy: { seq: 'asc' },
    select: { field: true, toStatus: true, createdAt: true, note: true },
  },
} satisfies Prisma.MerchantOrderInclude;

type ShipmentRow = Prisma.MerchantOrderGetPayload<{ include: typeof include }>;

const dispatchedAt = (s: ShipmentRow) =>
  s.events.find((e) => e.field === 'FULFILMENT' && e.toStatus === 'DISPATCHED')
    ?.createdAt ?? null;
const failedAttempts = (s: ShipmentRow) =>
  s.events.filter(
    (e) => e.field === 'DELIVERY' && e.toStatus === 'FAILED_ATTEMPT',
  );

/**
 * Seller Centre → Shipments (PRD §12): accepted orders on their way to the
 * customer. Delivery orders move dispatch → transit → delivered; problems are
 * failed, returned or lost deliveries; pickups wait for collection.
 */
@Controller('merchant/shipments')
@UseGuards(AuthGuard)
@Roles('MERCHANT')
export class MerchantShipmentsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list(@CurrentUser() user: AuthUser, @Query() q: ShipmentsQuery) {
    const store = await storeFor(this.prisma, user, q.store);
    const tab: Tab = q.tab ?? 'dispatch';
    const term = q.q?.trim();
    const search: Prisma.MerchantOrderWhereInput = term
      ? {
          OR: [
            { ref: { contains: term, mode: 'insensitive' } },
            { trackingRef: { contains: term, mode: 'insensitive' } },
            { dispatchCourier: { contains: term, mode: 'insensitive' } },
            { order: { contactName: { contains: term, mode: 'insensitive' } } },
          ],
        }
      : {};

    const [counts, rows, recent] = await Promise.all([
      Promise.all(
        TABS.map((t) =>
          this.prisma.merchantOrder.count({ where: tabWhere(t, store.id) }),
        ),
      ),
      this.prisma.merchantOrder.findMany({
        where: { AND: [tabWhere(tab, store.id), search] },
        // Oldest first while waiting (most urgent); newest first once delivered.
        orderBy:
          tab === 'delivered' ? { deliveredAt: 'desc' } : { acceptedAt: 'asc' },
        take: 200,
        include,
      }),
      // Courier performance over everything dispatched in the last 90 days.
      this.prisma.merchantOrder.findMany({
        where: {
          merchantId: store.id,
          method: 'DELIVERY',
          dispatchCourier: { not: null },
          events: {
            some: {
              field: 'FULFILMENT',
              toStatus: 'DISPATCHED',
              createdAt: { gte: new Date(Date.now() - 90 * DAY_MS) },
            },
          },
        },
        take: 2000,
        include,
      }),
    ]);

    const now = Date.now();
    return {
      tab,
      counts: Object.fromEntries(TABS.map((t, i) => [t, counts[i]])),
      items: rows.map((s) => {
        const sent = dispatchedAt(s);
        const failed = failedAttempts(s);
        const revealed = customerRevealed(s.fulfilmentStatus);
        return {
          ref: s.ref,
          method: s.method,
          fulfilmentStatus: s.fulfilmentStatus,
          deliveryStatus: s.deliveryStatus,
          customer: {
            name: s.order.contactName.split(' ')[0],
            phone:
              revealed &&
              s.fulfilmentStatus !== 'DELIVERED' &&
              s.fulfilmentStatus !== 'COMPLETED'
                ? s.order.contactPhone
                : null,
            area: s.order.addressArea,
            state: s.order.addressState,
          },
          courier: s.dispatchCourier,
          courierContact: s.dispatchContact,
          trackingRef: s.trackingRef,
          etaText: s.etaText,
          acceptedAt: s.acceptedAt,
          dispatchedAt: sent,
          deliveredAt: s.deliveredAt,
          /** Days since dispatch (in transit) or since acceptance (waiting). */
          daysWaiting: Math.floor(
            (now - (sent ?? s.acceptedAt ?? s.createdAt).getTime()) / DAY_MS,
          ),
          failedAttempts: failed.length,
          lastFailureNote: failed.at(-1)?.note ?? null,
          units: s.items.reduce((n, i) => n + i.qty, 0),
          totalKobo: kobo(
            s.items.reduce((t, i) => t + i.unitPriceKobo * BigInt(i.qty), 0n) +
              s.deliveryFeeKobo -
              s.discountKobo,
          ),
          actions: availableActions(s, false).filter((a) =>
            SHIPPING_ACTIONS.includes(a),
          ),
        };
      }),
      couriers: courierStats(recent),
    };
  }
}

/** Per courier: shipments, delivered share, failed attempts, average dispatch→delivery time. */
function courierStats(rows: ShipmentRow[]) {
  const by = new Map<
    string,
    { shipments: number; delivered: number; failed: number; hours: number[] }
  >();
  // Every spelling seen per courier, to show the one used most often.
  const spellings = new Map<string, Map<string, number>>();
  for (const s of rows) {
    // "GIG Logistics" and "gig logistics" are the same courier.
    const name = (s.dispatchCourier ?? '').trim();
    const key = name.toLowerCase();
    const c = by.get(key) ?? {
      shipments: 0,
      delivered: 0,
      failed: 0,
      hours: [],
    };
    c.shipments += 1;
    c.failed += failedAttempts(s).length;
    const sent = dispatchedAt(s);
    if (
      s.deliveredAt &&
      ['DELIVERED', 'COMPLETED'].includes(s.fulfilmentStatus)
    ) {
      c.delivered += 1;
      if (sent)
        c.hours.push((s.deliveredAt.getTime() - sent.getTime()) / 3_600_000);
    }
    by.set(key, c);
    const seen = spellings.get(key) ?? new Map<string, number>();
    seen.set(name, (seen.get(name) ?? 0) + 1);
    spellings.set(key, seen);
  }
  return [...by.entries()]
    .map(([key, c]) => ({
      // Most used spelling; on a tie the properly capitalised one, then alphabetical, so it never flips.
      courier: [...(spellings.get(key) ?? new Map([[key, 1]])).entries()].sort(
        (a, b) =>
          b[1] - a[1] ||
          capitals(b[0]) - capitals(a[0]) ||
          a[0].localeCompare(b[0]),
      )[0][0],
      shipments: c.shipments,
      delivered: c.delivered,
      deliveredRate: c.shipments
        ? Math.round((c.delivered / c.shipments) * 100)
        : 0,
      failedAttempts: c.failed,
      averageHours: c.hours.length
        ? Math.round(c.hours.reduce((a, b) => a + b, 0) / c.hours.length)
        : null,
    }))
    .sort((a, b) => b.shipments - a.shipments);
}

/** "GIG Logistics" beats "gig logistics" when both are used equally. */
const capitals = (s: string) => (s.match(/[A-Z]/g) ?? []).length;
