// Customer orders as served by the API (GET /orders/:ref). Money is in kobo.

export type PaymentMethod = 'CARD' | 'TRANSFER' | 'USSD';

/** Hold times match the API (PRD §10.3). */
export const paymentMethods: {id: PaymentMethod;label: string;hint: string;holdMinutes: number;}[] = [
{ id: 'CARD', label: 'Debit card', hint: 'Visa, Mastercard or Verve', holdMinutes: 30 },
{ id: 'TRANSFER', label: 'Bank transfer', hint: 'Pay into a one-time account number', holdMinutes: 60 },
{ id: 'USSD', label: 'USSD', hint: 'Dial a code from your bank phone line', holdMinutes: 30 }];


export type PaymentStatus =
'AWAITING_PAYMENT' |
'PAID' |
'PAYMENT_FAILED' |
'PARTIALLY_REFUNDED' |
'REFUNDED' |
'LATE_PAYMENT_REVIEW';

export type FulfilmentStatus =
'PENDING_ACCEPTANCE' |
'ACCEPTED' |
'PREPARING' |
'READY_FOR_PICKUP' |
'DISPATCHED' |
'DELIVERED' |
'COMPLETED' |
'REJECTED' |
'CANCELLED' |
'RETURN_REQUESTED' |
'RETURNED' |
'DISPUTED';

export type DeliveryStatus =
'NOT_STARTED' |
'ASSIGNED' |
'PICKED_UP' |
'IN_TRANSIT' |
'OUT_FOR_DELIVERY' |
'DELIVERED' |
'FAILED_ATTEMPT' |
'RETURNED_TO_SENDER' |
'LOST';

export type Refund = {
  amountKobo: number;
  status: 'PENDING' | 'PROCESSING' | 'SUCCEEDED' | 'FAILED' | 'NEEDS_REVIEW';
  reason: string;
  createdAt: string;
  completedAt: string | null;
};

export type ApiOrder = {
  ref: string;
  createdAt: string;
  channel: 'WEB' | 'WHATSAPP';
  paymentStatus: PaymentStatus;
  paymentMethod: PaymentMethod;
  holdUntil: string;
  paidAt: string | null;
  contact: {name: string;phone: string;whatsappUpdates: boolean;};
  address: {state: string;area: string;line: string;instructions: string;};
  totals: {itemsKobo: number;deliveryKobo: number;discountKobo: number;grandTotalKobo: number;};
  refunds: Refund[];
  subOrders: {
    ref: string;
    store: {slug: string;name: string;};
    method: 'DELIVERY' | 'PICKUP';
    deliveryFeeKobo: number;
    discountKobo: number;
    etaText: string | null;
    pickupAddress: string | null;
    fulfilmentStatus: FulfilmentStatus;
    deliveryStatus: DeliveryStatus;
    dispatch: {courier: string;contact: string | null;trackingRef: string | null;} | null;
    rejectReason: string | null;
    cancelReason: string | null;
    refunds: Refund[];
    items: {
      productName: string;
      variantName: string;
      imageUrl: string | null;
      qty: number;
      unitPriceKobo: number;
      lineTotalKobo: number;
    }[];
  }[];
};

export type Quote = {
  state: string;
  groups: {
    store: {slug: string;name: string;city: string;};
    options: {delivery: {feeKobo: number;etaText: string;} | null;pickup: {address: string;} | null;};
    method: 'DELIVERY' | 'PICKUP' | null;
    itemsKobo: number;
    deliveryFeeKobo: number;
    discountKobo: number;
    promotion: {name: string;code: string | null;label: string;} | null;
    items: {variantId: string;productName: string;variantName: string;qty: number;unitPriceKobo: number;}[];
  }[];
  itemsKobo: number;
  deliveryKobo: number;
  discountKobo: number;
  grandTotalKobo: number;
  /** Set when a code was sent: whether it applied, and why not. */
  promo: {code: string;applied: boolean;message: string;store: string | null;betterOffer: boolean;} | null;
  problems: string[];
  canPlaceOrder: boolean;
  cartChanged: boolean;
};

export const isPaid = (s: PaymentStatus) => s === 'PAID' || s === 'PARTIALLY_REFUNDED' || s === 'REFUNDED';
