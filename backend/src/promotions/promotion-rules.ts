import type { PromotionType } from '@prisma/client';
import { naira } from '../common/money';

/** The parts of a promotion the rules need. */
export type PromoRule = {
  id: string;
  merchantId: string;
  name: string;
  code: string | null;
  type: PromotionType;
  percentOff: number | null;
  amountOffKobo: bigint | null;
  maxDiscountKobo: bigint | null;
  minSpendKobo: bigint;
  startsAt: Date;
  endsAt: Date | null;
  totalLimit: number | null;
  perCustomerLimit: number | null;
  usedCount: number;
  active: boolean;
};

/** One store's part of the cart. */
export type GroupInput = {
  storeName: string;
  itemsKobo: bigint;
  deliveryFeeKobo: bigint;
  method: 'DELIVERY' | 'PICKUP' | null;
};

export type Outcome =
  { ok: true; discountKobo: bigint } | { ok: false; reason: string };

export const isLive = (p: PromoRule, now: Date) =>
  p.active && p.startsAt <= now && (!p.endsAt || p.endsAt > now);

/**
 * The discount a promotion gives on one store's group, or why it doesn't apply.
 * Never more than the store's items (or its delivery fee for free delivery).
 */
export function evaluate(
  p: PromoRule,
  g: GroupInput,
  now: Date,
  usedByCustomer = 0,
): Outcome {
  if (!p.active || p.startsAt > now)
    return { ok: false, reason: 'That code isn’t active yet.' };
  if (p.endsAt && p.endsAt <= now)
    return { ok: false, reason: 'That code has expired.' };
  if (p.totalLimit !== null && p.usedCount >= p.totalLimit)
    return { ok: false, reason: 'That code has been fully used.' };
  if (p.perCustomerLimit !== null && usedByCustomer >= p.perCustomerLimit)
    return { ok: false, reason: 'You’ve already used this code.' };
  if (g.itemsKobo < p.minSpendKobo)
    return {
      ok: false,
      reason: `Spend ${naira(p.minSpendKobo)} or more at ${g.storeName} to use this promotion.`,
    };

  switch (p.type) {
    case 'PERCENT': {
      let d = (g.itemsKobo * BigInt(p.percentOff ?? 0)) / 100n;
      if (p.maxDiscountKobo !== null && d > p.maxDiscountKobo)
        d = p.maxDiscountKobo;
      return d > 0n
        ? { ok: true, discountKobo: d }
        : { ok: false, reason: 'Nothing to discount.' };
    }
    case 'FIXED': {
      const d =
        (p.amountOffKobo ?? 0n) < g.itemsKobo
          ? (p.amountOffKobo ?? 0n)
          : g.itemsKobo;
      return d > 0n
        ? { ok: true, discountKobo: d }
        : { ok: false, reason: 'Nothing to discount.' };
    }
    case 'FREE_DELIVERY':
      if (g.method !== 'DELIVERY' || g.deliveryFeeKobo === 0n)
        return {
          ok: false,
          reason:
            'This promotion gives free delivery; choose delivery to use it.',
        };
      return { ok: true, discountKobo: g.deliveryFeeKobo };
  }
}

/** Short customer-facing label, e.g. "10% off", "₦1,000 off", "Free delivery". */
export function describe(
  p: Pick<
    PromoRule,
    'type' | 'percentOff' | 'amountOffKobo' | 'maxDiscountKobo' | 'minSpendKobo'
  >,
) {
  const base =
    p.type === 'PERCENT'
      ? `${p.percentOff}% off${p.maxDiscountKobo !== null ? ` (up to ${naira(p.maxDiscountKobo)})` : ''}`
      : p.type === 'FIXED'
        ? `${naira(p.amountOffKobo ?? 0n)} off`
        : 'Free delivery';
  return p.minSpendKobo > 0n
    ? `${base} on orders of ${naira(p.minSpendKobo)} or more`
    : base;
}

/**
 * Splits an items discount across order lines in proportion to their value, in
 * whole kobo (largest remainder), so each line's commission can be charged on
 * what the customer actually paid for it. The shares always add up exactly.
 */
export function allocate(discountKobo: bigint, lineKobo: bigint[]): bigint[] {
  const total = lineKobo.reduce((a, b) => a + b, 0n);
  if (discountKobo <= 0n || total <= 0n) return lineKobo.map(() => 0n);
  // Never more than the lines are worth, whatever the caller passes.
  const d = discountKobo > total ? total : discountKobo;
  const shares = lineKobo.map((l) => (d * l) / total);
  const remainders = lineKobo.map((l, i) => ({
    i,
    r: (d * l) % total,
  }));
  let left = d - shares.reduce((a, b) => a + b, 0n);
  remainders.sort((a, b) => (b.r > a.r ? 1 : b.r < a.r ? -1 : a.i - b.i));
  for (const { i } of remainders) {
    if (left <= 0n) break;
    if (shares[i] < lineKobo[i]) {
      shares[i] += 1n;
      left -= 1n;
    }
  }
  return shares;
}
