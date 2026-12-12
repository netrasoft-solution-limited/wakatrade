import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { useApi } from '../hooks/useApi';
import { api, ApiError, naira } from '../lib/api';
import { formatPhone } from '../lib/format';
import type {
  CancelReason,
  DeliveryStatus,
  FulfilmentStatus,
  HistoryEntry,
  MerchantOrder,
  PaymentStatus,
  RejectReason } from
'../data/merchantOrders';

/* ---------- API shapes (backend GET /merchant/orders, /merchant/orders/:ref) ---------- */

export type ApiSubOrder = {
  ref: string;
  orderRef: string;
  store: {slug: string;name: string;};
  placedAt: string;
  paidAt: string | null;
  channel: 'WEB' | 'WHATSAPP';
  method: 'DELIVERY' | 'PICKUP';
  fulfilmentStatus: string;
  deliveryStatus: string;
  acceptBy: string | null;
  rejectReason: string | null;
  rejectNote: string | null;
  cancelReason: string | null;
  customer: {
    revealed: boolean;
    name: string;
    phone: string;
    state: string;
    area: string;
    addressLine: string | null;
    instructions: string | null;
  };
  dispatch: {courier: string;contact: string | null;trackingRef: string | null;} | null;
  items: {productName: string;variantName: string;sku: string;imageUrl: string | null;qty: number;unitPriceKobo: number;commissionKobo: number;}[];
  totals: {itemsKobo: number;deliveryFeeKobo: number;discountKobo: number;totalKobo: number;commissionKobo: number;netKobo: number;};
  refund: {amountKobo: number;status: string;} | null;
  actions: string[];
  history: {at: string;field: string;from: string | null;to: string;actor: 'merchant' | 'customer' | 'wakatrade';note: string | null;}[];
};

export type ApiSubOrderSummary = {
  ref: string;
  placedAt: string;
  paidAt: string | null;
  channel: 'WEB' | 'WHATSAPP';
  method: 'DELIVERY' | 'PICKUP';
  fulfilmentStatus: string;
  deliveryStatus: string;
  acceptBy: string | null;
  paymentStatus: string;
  customer: {name: string;area: string;state: string;};
  items: {productName: string;variantName: string;qty: number;unitPriceKobo: number;}[];
  units: number;
  totalKobo: number;
};

export type ApiOrderList = {
  store: {slug: string;name: string;};
  statusCounts: Partial<Record<string, number>>;
  total: number;
  items: ApiSubOrderSummary[];
};

const lower = <T extends string,>(s: string) => s.toLowerCase() as T;

const historyLabel = (h: ApiSubOrder['history'][number], method: string, cancelReason: string | null): string | null => {
  if (h.field === 'PAYMENT')
  return h.to === 'PAID' ?
  'Payment confirmed' :
  h.to === 'REFUND_PENDING' ?
  'Refund started' :
  h.to === 'REFUND_SUCCEEDED' ?
  'Refund sent to the customer' :
  null;
  if (h.field === 'DELIVERY')
  return h.to === 'FAILED_ATTEMPT' ? 'Delivery attempt failed' : h.to === 'OUT_FOR_DELIVERY' ? 'Out for delivery again' : null;
  switch (h.to) {
    case 'PENDING_ACCEPTANCE':return null;
    case 'ACCEPTED':return 'Order accepted';
    case 'PREPARING':return 'Preparing order';
    case 'READY_FOR_PICKUP':return 'Ready for pickup';
    case 'DISPATCHED':return h.note ? `Dispatched · ${h.note}` : 'Dispatched';
    case 'DELIVERED':return method === 'PICKUP' ? 'Collected by customer' : 'Delivered';
    case 'REJECTED':return 'Order rejected';
    case 'CANCELLED':return cancelReason === 'merchant_timeout' ? 'Not accepted in time — cancelled automatically' : 'Order cancelled';
    default:return h.to.toLowerCase().replace(/_/g, ' ');
  }
};

/** Server sub-order → the Seller Centre's MerchantOrder shape (naira, lower-case statuses). */
export function toMerchantOrder(o: ApiSubOrder): MerchantOrder {
  const c = o.customer;
  const history: HistoryEntry[] = [
  { at: o.placedAt, label: o.channel === 'WHATSAPP' ? 'Order placed on WhatsApp' : 'Order placed on the website', actor: 'Customer' },
  ...o.history.flatMap((h) => {
    const label = historyLabel(h, o.method, o.cancelReason);
    if (!label) return [];
    const entry: HistoryEntry = {
      at: h.at,
      label,
      actor: h.actor === 'merchant' ? 'You' : h.actor === 'customer' ? 'Customer' : 'WakaTrade'
    };
    if (h.note && h.to !== 'DISPATCHED') entry.note = h.note;
    return [entry];
  })];

  return {
    id: o.ref,
    ref: o.ref,
    parentRef: o.orderRef,
    channel: o.channel === 'WHATSAPP' ? 'whatsapp' : 'web',
    placedAt: o.placedAt,
    acceptBy: o.acceptBy ?? o.placedAt,
    customer: {
      name: c.name,
      phone: formatPhone(c.phone),
      city: c.state,
      area: c.area,
      address: o.method === 'PICKUP' ? 'Customer pickup' : c.revealed && c.addressLine ? `${c.addressLine}, ${c.area}, ${c.state}` : `${c.area}, ${c.state}`,
      instructions: c.instructions || undefined
    },
    method: o.method === 'PICKUP' ? 'pickup' : 'delivery',
    items: o.items.map((i, n) => ({
      variantId: `${o.ref}-${n}`,
      name: i.productName,
      variantName: i.variantName,
      sku: i.sku,
      image: i.imageUrl ?? '',
      qty: i.qty,
      unitPrice: naira(i.unitPriceKobo)
    })),
    deliveryFee: naira(o.totals.deliveryFeeKobo),
    discount: naira(o.totals.discountKobo),
    payment: o.refund?.status === 'SUCCEEDED' ? 'refunded' : 'paid',
    fulfilment: lower<FulfilmentStatus>(o.fulfilmentStatus),
    delivery: lower<DeliveryStatus>(o.deliveryStatus),
    dispatch: o.dispatch ?
    { courier: o.dispatch.courier, contact: o.dispatch.contact ?? undefined, trackingRef: o.dispatch.trackingRef ?? undefined } :
    undefined,
    rejectReason: (o.rejectReason as RejectReason | null) ?? undefined,
    cancelReason: (o.cancelReason as CancelReason | null) ?? undefined,
    refund: o.refund ? { amount: naira(o.refund.amountKobo), status: o.refund.status === 'SUCCEEDED' ? 'completed' : 'pending' } : undefined,
    history
  };
}

/** List row → MerchantOrder (enough for the orders table). */
export function summaryToMerchantOrder(o: ApiSubOrderSummary): MerchantOrder {
  return {
    id: o.ref,
    ref: o.ref,
    parentRef: o.ref.replace(/-[A-Z]$/, ''),
    channel: o.channel === 'WHATSAPP' ? 'whatsapp' : 'web',
    placedAt: o.placedAt,
    acceptBy: o.acceptBy ?? o.placedAt,
    customer: { name: o.customer.name, phone: '', city: o.customer.state, area: o.customer.area, address: `${o.customer.area}, ${o.customer.state}` },
    method: o.method === 'PICKUP' ? 'pickup' : 'delivery',
    items: o.items.map((i, n) => ({
      variantId: `${o.ref}-${n}`,
      name: i.productName,
      variantName: i.variantName,
      sku: '',
      image: '',
      qty: i.qty,
      unitPrice: naira(i.unitPriceKobo)
    })),
    // The list total already includes delivery and discount; keep orderTotal() consistent with it.
    deliveryFee: naira(o.totalKobo) - o.items.reduce((s, i) => s + naira(i.unitPriceKobo) * i.qty, 0),
    discount: 0,
    payment: lower<PaymentStatus>(o.paymentStatus),
    fulfilment: lower<FulfilmentStatus>(o.fulfilmentStatus),
    delivery: lower<DeliveryStatus>(o.deliveryStatus),
    history: []
  };
}

/* ---------- One sub-order and its actions (Seller Centre order page) ---------- */

type DispatchInfo = {courier: string;contact?: string;trackingRef?: string;};

type Store = {
  orders: MerchantOrder[];
  loading: boolean;
  loadError: ApiError | undefined;
  /** Why the last action was refused, shown above the action panel. */
  actionError: string;
  busy: boolean;
  /** Actions the server allows right now (it decides; the UI only offers these). */
  allowed: string[];
  accept: (id: string) => void;
  reject: (id: string, reason: RejectReason, note: string) => void;
  startPreparing: (id: string) => void;
  markReadyForPickup: (id: string) => void;
  dispatch: (id: string, info: DispatchInfo) => void;
  markDelivered: (id: string) => void;
  reportFailedAttempt: (id: string, note: string) => void;
  retryDelivery: (id: string) => void;
};

const StoreContext = createContext<Store | null>(null);

export function MerchantOrderProvider({ orderRef, children }: {orderRef: string;children: ReactNode;}) {
  const res = useApi<ApiSubOrder>(`/merchant/orders/${encodeURIComponent(orderRef)}`);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');

  const act = useCallback(
    (action: string, body: object = {}) => {
      setBusy(true);
      setActionError('');
      api<ApiSubOrder>(`/merchant/orders/${encodeURIComponent(orderRef)}/${action}`, { body }).
      then(res.set).
      catch((e: unknown) => {
        setActionError(e instanceof ApiError ? e.message : 'That didn’t work. Please try again.');
        void res.reload();
      }).
      finally(() => setBusy(false));
    },
    [orderRef, res]
  );

  const value: Store = {
    orders: res.data ? [toMerchantOrder(res.data)] : [],
    loading: res.loading && !res.data,
    loadError: res.error,
    actionError,
    busy,
    allowed: res.data?.actions ?? [],
    accept: () => act('accept'),
    reject: (_id, reason, note) => act('reject', { reason, ...(note.trim() ? { note: note.trim() } : {}) }),
    startPreparing: () => act('prepare'),
    markReadyForPickup: () => act('ready'),
    dispatch: (_id, info) => act('dispatch', info),
    markDelivered: () => act('deliver'),
    reportFailedAttempt: (_id, note) => act('failed-attempt', note.trim() ? { note: note.trim() } : {}),
    retryDelivery: () => act('retry-delivery')
  };

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useMerchantOrders(): Store {
  const store = useContext(StoreContext);
  if (!store) throw new Error('useMerchantOrders must be used inside MerchantOrderProvider');
  return store;
}
