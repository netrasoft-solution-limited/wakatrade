import type {
  DeliveryStatus,
  FulfilmentMethod,
  FulfilmentStatus,
} from '@prisma/client';

/** What a merchant can do to one of their sub-orders (PRD §8.4). */
export const MERCHANT_ACTIONS = [
  'accept',
  'reject',
  'prepare',
  'ready',
  'dispatch',
  'deliver',
  'failed_attempt',
  'retry_delivery',
] as const;
export type MerchantAction = (typeof MERCHANT_ACTIONS)[number];

type Rule = {
  from: FulfilmentStatus[];
  to: FulfilmentStatus;
  methods: FulfilmentMethod[];
  /** Required current delivery status, when the action is about delivery. */
  deliveryFrom?: DeliveryStatus[];
  deliveryTo?: DeliveryStatus;
};

const BOTH: FulfilmentMethod[] = ['DELIVERY', 'PICKUP'];

/**
 * The allowed-transition table (PRD §10.2). Anything not listed is refused.
 * Pickup orders go ready → collected; delivery orders go dispatched → delivered.
 */
export const RULES: Record<MerchantAction, Rule> = {
  accept: { from: ['PENDING_ACCEPTANCE'], to: 'ACCEPTED', methods: BOTH },
  reject: { from: ['PENDING_ACCEPTANCE'], to: 'REJECTED', methods: BOTH },
  prepare: { from: ['ACCEPTED'], to: 'PREPARING', methods: BOTH },
  ready: {
    from: ['ACCEPTED', 'PREPARING'],
    to: 'READY_FOR_PICKUP',
    methods: ['PICKUP'],
  },
  dispatch: {
    from: ['ACCEPTED', 'PREPARING'],
    to: 'DISPATCHED',
    methods: ['DELIVERY'],
    deliveryTo: 'IN_TRANSIT',
  },
  deliver: {
    from: ['DISPATCHED', 'READY_FOR_PICKUP'],
    to: 'DELIVERED',
    methods: BOTH,
    deliveryTo: 'DELIVERED',
  },
  failed_attempt: {
    from: ['DISPATCHED'],
    to: 'DISPATCHED',
    methods: ['DELIVERY'],
    deliveryFrom: ['IN_TRANSIT', 'OUT_FOR_DELIVERY'],
    deliveryTo: 'FAILED_ATTEMPT',
  },
  retry_delivery: {
    from: ['DISPATCHED'],
    to: 'DISPATCHED',
    methods: ['DELIVERY'],
    deliveryFrom: ['FAILED_ATTEMPT'],
    deliveryTo: 'OUT_FOR_DELIVERY',
  },
};

export type SubOrderState = {
  fulfilmentStatus: FulfilmentStatus;
  deliveryStatus: DeliveryStatus;
  method: FulfilmentMethod;
};

export type TransitionCheck =
  | { ok: true }
  /** Already in the target state: repeat requests succeed without a second change. */
  | { ok: false; already: true }
  | { ok: false; already: false; code: 'WRONG_METHOD' | 'INVALID_TRANSITION' };

export function checkTransition(
  action: MerchantAction,
  s: SubOrderState,
): TransitionCheck {
  const rule = RULES[action];
  const inTarget =
    s.fulfilmentStatus === rule.to &&
    (!rule.deliveryTo || s.deliveryStatus === rule.deliveryTo);
  if (inTarget && rule.methods.includes(s.method))
    return { ok: false, already: true };
  if (!rule.methods.includes(s.method))
    return { ok: false, already: false, code: 'WRONG_METHOD' };
  const fromOk =
    rule.from.includes(s.fulfilmentStatus) &&
    (!rule.deliveryFrom || rule.deliveryFrom.includes(s.deliveryStatus));
  return fromOk
    ? { ok: true }
    : { ok: false, already: false, code: 'INVALID_TRANSITION' };
}

/** Actions the merchant can take right now, for the UI to show. */
export function availableActions(
  s: SubOrderState,
  acceptOpen: boolean,
): MerchantAction[] {
  return MERCHANT_ACTIONS.filter((a) => {
    if ((a === 'accept' || a === 'reject') && !acceptOpen) return false;
    return checkTransition(a, s).ok;
  });
}

export const REJECT_REASONS = [
  'out_of_stock',
  'cannot_deliver',
  'pricing_error',
  'other',
] as const;
export type RejectReason = (typeof REJECT_REASONS)[number];

export const REJECT_REASON_LABELS: Record<RejectReason, string> = {
  out_of_stock: 'Out of stock',
  cannot_deliver: 'Can’t deliver to this location',
  pricing_error: 'Pricing error',
  other: 'Other reason',
};

/** Customer details are revealed only while the merchant is fulfilling (PRD §20, least privilege). */
export const customerRevealed = (f: FulfilmentStatus) =>
  !['PENDING_ACCEPTANCE', 'REJECTED', 'CANCELLED'].includes(f);
