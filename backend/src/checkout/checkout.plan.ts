import type { FulfilmentMethod, Merchant, DeliveryRate } from '@prisma/client';
import { kobo } from '../common/money';
import type { CartLineRow } from '../cart/cart.service';

export type MethodChoice = Record<string, FulfilmentMethod | undefined>;

export type GroupPlan = {
  merchant: Merchant;
  lines: CartLineRow[];
  delivery: { feeKobo: bigint; etaText: string } | null;
  pickupAddress: string | null;
  method: FulfilmentMethod | null;
  itemsKobo: bigint;
  deliveryFeeKobo: bigint;
  /** Store-funded promotion on this group (0 if none); set after buildPlan. */
  discountKobo: bigint;
  promotion: {
    id: string;
    name: string;
    code: string | null;
    type: 'PERCENT' | 'FIXED' | 'FREE_DELIVERY';
    label: string;
  } | null;
};

export type CheckoutPlan = {
  groups: GroupPlan[];
  itemsKobo: bigint;
  deliveryKobo: bigint;
  discountKobo: bigint;
  /** items + delivery − discount. */
  grandKobo: bigint;
  /** Human-readable reasons the order can't be placed as chosen. */
  problems: string[];
};

/**
 * Groups cart lines by merchant and works out delivery or pickup for each
 * (PRD §6.5, §12). Delivery is quoted per merchant sub-order; when a merchant
 * doesn't deliver to the state, pickup is offered instead, and if neither is
 * possible the order is blocked rather than charging an unquoted fee.
 */
export function buildPlan(
  lines: CartLineRow[],
  rates: Map<string, DeliveryRate[]>,
  state: string,
  chosen: MethodChoice = {},
): CheckoutPlan {
  const byMerchant = new Map<string, CartLineRow[]>();
  for (const l of lines) {
    const id = l.variant.product.merchantId;
    byMerchant.set(id, [...(byMerchant.get(id) ?? []), l]);
  }

  const problems: string[] = [];
  const groups: GroupPlan[] = [...byMerchant.values()].map((group) => {
    const merchant = group[0].variant.product.merchant;
    const rate = (rates.get(merchant.id) ?? []).find((r) => r.state === state);
    const delivery = rate
      ? { feeKobo: rate.feeKobo, etaText: rate.etaText }
      : null;
    const pickupAddress = merchant.pickupAddress;
    const pick = chosen[merchant.slug];

    let method: FulfilmentMethod | null;
    if (pick === 'DELIVERY' && delivery) method = 'DELIVERY';
    else if (pick === 'PICKUP' && pickupAddress) method = 'PICKUP';
    else if (pick) {
      method = null;
      problems.push(
        pick === 'DELIVERY'
          ? `${merchant.name} doesn’t deliver to ${state}.`
          : `${merchant.name} doesn’t offer pickup.`,
      );
    } else method = delivery ? 'DELIVERY' : pickupAddress ? 'PICKUP' : null;

    if (!method && !pick) {
      problems.push(
        `${merchant.name} doesn’t deliver to ${state} and has no pickup. Remove their items to continue.`,
      );
    }

    const itemsKobo = group.reduce(
      (s, l) => s + l.variant.priceKobo * BigInt(l.qty),
      0n,
    );
    const deliveryFeeKobo =
      method === 'DELIVERY' && delivery ? delivery.feeKobo : 0n;
    return {
      merchant,
      lines: group,
      delivery,
      pickupAddress,
      method,
      itemsKobo,
      deliveryFeeKobo,
      discountKobo: 0n,
      promotion: null,
    };
  });

  const itemsKobo = groups.reduce((s, g) => s + g.itemsKobo, 0n);
  const deliveryKobo = groups.reduce((s, g) => s + g.deliveryFeeKobo, 0n);
  return {
    groups,
    itemsKobo,
    deliveryKobo,
    discountKobo: 0n,
    grandKobo: itemsKobo + deliveryKobo,
    problems,
  };
}

/** API shape of a plan. */
export function planView(plan: CheckoutPlan, state: string) {
  return {
    state,
    groups: plan.groups.map((g) => ({
      store: {
        slug: g.merchant.slug,
        name: g.merchant.name,
        city: g.merchant.city,
      },
      options: {
        delivery: g.delivery
          ? { feeKobo: kobo(g.delivery.feeKobo), etaText: g.delivery.etaText }
          : null,
        pickup: g.pickupAddress ? { address: g.pickupAddress } : null,
      },
      method: g.method,
      itemsKobo: kobo(g.itemsKobo),
      deliveryFeeKobo: kobo(g.deliveryFeeKobo),
      discountKobo: kobo(g.discountKobo),
      promotion: g.promotion
        ? {
            name: g.promotion.name,
            code: g.promotion.code,
            label: g.promotion.label,
          }
        : null,
      items: g.lines.map((l) => ({
        variantId: l.variantId,
        productName: l.variant.product.name,
        variantName: l.variant.name,
        qty: l.qty,
        unitPriceKobo: kobo(l.variant.priceKobo),
      })),
    })),
    itemsKobo: kobo(plan.itemsKobo),
    deliveryKobo: kobo(plan.deliveryKobo),
    discountKobo: kobo(plan.discountKobo),
    grandTotalKobo: kobo(plan.grandKobo),
    problems: plan.problems,
    canPlaceOrder: plan.problems.length === 0 && plan.groups.length > 0,
  };
}
