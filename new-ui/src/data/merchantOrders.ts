// Merchant view of sub-orders (PRD §10.1–10.2). Payment, fulfilment and
// delivery are three independent state machines, never one combined field.

/** Payment status of the parent order (shared by all its sub-orders). */
export type PaymentStatus =
'awaiting_payment' |
'paid' |
'payment_failed' |
'partially_refunded' |
'refunded' |
'late_payment_review';

/** Fulfilment status of this merchant's sub-order. */
export type FulfilmentStatus =
'pending_acceptance' |
'accepted' |
'preparing' |
'ready_for_pickup' |
'dispatched' |
'delivered' |
'completed' |
'rejected' |
'cancelled' |
'return_requested' |
'returned' |
'disputed';

/** Status of the delivery record for this sub-order. */
export type DeliveryStatus =
'not_started' |
'assigned' |
'picked_up' |
'in_transit' |
'out_for_delivery' |
'delivered' |
'failed_attempt' |
'returned_to_sender' |
'lost';

export type FulfilmentMethod = 'delivery' | 'pickup';
export type Channel = 'whatsapp' | 'web';

export type RejectReason = 'out_of_stock' | 'cannot_deliver' | 'pricing_error' | 'other';
export type CancelReason = 'merchant_timeout' | 'customer_request' | 'admin';

export const rejectReasons: {id: RejectReason;label: string;}[] = [
{ id: 'out_of_stock', label: 'Item is out of stock' },
{ id: 'cannot_deliver', label: 'Can’t deliver to this location' },
{ id: 'pricing_error', label: 'Price was listed wrongly' },
{ id: 'other', label: 'Other reason' }];


export const cancelReasonLabels: Record<CancelReason, string> = {
  merchant_timeout: 'Not accepted in time — cancelled automatically',
  customer_request: 'Cancelled by the customer',
  admin: 'Cancelled by WakaTrade'
};

export type OrderItem = {
  variantId: string;
  name: string;
  variantName: string;
  sku: string;
  image: string;
  qty: number;
  /** Price snapshot at order time, whole naira. */
  unitPrice: number;
};

export type HistoryEntry = {
  at: string;
  label: string;
  actor: 'Customer' | 'WakaTrade' | 'You' | 'Courier';
  note?: string;
};

export type MerchantOrder = {
  id: string;
  /** This merchant's sub-order reference. */
  ref: string;
  /** Customer's overall order reference. */
  parentRef: string;
  channel: Channel;
  placedAt: string;
  /** Deadline to accept; only meaningful while pending acceptance. */
  acceptBy: string;
  customer: {
    name: string;
    phone: string;
    city: string;
    area: string;
    address: string;
    instructions?: string;
  };
  method: FulfilmentMethod;
  items: OrderItem[];
  deliveryFee: number;
  /** Platform discount allocated to this sub-order. */
  discount: number;
  payment: PaymentStatus;
  fulfilment: FulfilmentStatus;
  delivery: DeliveryStatus;
  dispatch?: {courier: string;contact?: string;trackingRef?: string;};
  rejectReason?: RejectReason;
  cancelReason?: CancelReason;
  refund?: {amount: number;status: 'pending' | 'completed';};
  history: HistoryEntry[];
};

export const orderSubtotal = (o: MerchantOrder) => o.items.reduce((s, i) => s + i.qty * i.unitPrice, 0);
export const orderTotal = (o: MerchantOrder) => orderSubtotal(o) + o.deliveryFee - o.discount;
export const orderUnits = (o: MerchantOrder) => o.items.reduce((s, i) => s + i.qty, 0);

/** Customer details the merchant may see before accepting (PRD §20: least privilege). */
export const canSeeFullCustomer = (o: MerchantOrder) =>
!['pending_acceptance', 'rejected', 'cancelled'].includes(o.fulfilment);

export function maskPhone(phone: string) {
  const digits = phone.replace(/\s/g, '');
  return `${digits.slice(0, 4)} ${digits.slice(4, 7)} ••• ••${digits.slice(-2)}`;
}
