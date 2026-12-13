import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AlertCircleIcon, BadgeCheckIcon, CheckCircle2Icon, ClockIcon, Loader2Icon, MessageCircleIcon, ShieldCheckIcon } from 'lucide-react';
import { isPaid, paymentMethods, type ApiOrder, type DeliveryStatus, type FulfilmentStatus, type Refund } from '../data/customerOrders';
import { CustomerSignIn } from '../components/storefront/CustomerSignIn';
import { RateItems } from '../components/storefront/RateItems';
import { SellerMessages } from '../components/storefront/SellerMessages';
import { StoreLayout } from '../components/storefront/StoreLayout';
import { formatNaira, formatPhone } from '../lib/format';
import { formatDateTime, formatRemaining, useNow } from '../hooks/useNow';
import { useApi } from '../hooks/useApi';
import { api, errorMessage, naira } from '../lib/api';
import { useAuth } from '../state/AuthStore';

/** Customer-facing wording for each seller's progress. */
const fulfilmentText: Partial<Record<FulfilmentStatus, [string, string]>> = {
  PENDING_ACCEPTANCE: ['Waiting for the seller to confirm', 'bg-amber-50 text-amber-900'],
  ACCEPTED: ['Confirmed by the seller', 'bg-sky-50 text-sky-900'],
  PREPARING: ['Being prepared', 'bg-sky-50 text-sky-900'],
  READY_FOR_PICKUP: ['Ready for pickup', 'bg-green-50 text-green-900'],
  DISPATCHED: ['On the way', 'bg-sky-50 text-sky-900'],
  DELIVERED: ['Delivered', 'bg-green-50 text-green-900'],
  COMPLETED: ['Completed', 'bg-green-50 text-green-900'],
  REJECTED: ['Cancelled by the seller', 'bg-red-50 text-red-800'],
  CANCELLED: ['Cancelled', 'bg-red-50 text-red-800']
};

const deliveryText: Partial<Record<DeliveryStatus, string>> = {
  IN_TRANSIT: 'In transit',
  OUT_FOR_DELIVERY: 'Out for delivery',
  FAILED_ATTEMPT: 'Delivery attempt failed — the seller will contact you',
  DELIVERED: 'Delivered'
};

const cancelText: Record<string, string> = {
  out_of_stock: 'The seller ran out of stock.',
  cannot_deliver: 'The seller can’t deliver to your location.',
  pricing_error: 'The item was listed at the wrong price.',
  other: 'The seller couldn’t fulfil it.',
  merchant_timeout: 'The seller didn’t confirm in time.',
  payment_not_received: 'Payment wasn’t received in time.'
};

const refundText = (r: Refund) =>
r.status === 'SUCCEEDED' ?
`Refund of ${formatNaira(naira(r.amountKobo))} sent to your original payment method${r.completedAt ? ` on ${formatDateTime(r.completedAt)}` : ''}. Banks can take a few working days to show it.` :
r.status === 'FAILED' || r.status === 'NEEDS_REVIEW' ?
`Refund of ${formatNaira(naira(r.amountKobo))}: our team is handling it. You don’t need to do anything.` :
`Refund of ${formatNaira(naira(r.amountKobo))} is on its way to your original payment method.`;

export function CustomerOrderPage() {
  const { ref } = useParams();
  const auth = useAuth();
  const signedIn = auth.user !== undefined && auth.user !== null;
  const res = useApi<ApiOrder>(signedIn && ref ? `/orders/${encodeURIComponent(ref)}` : null);

  return (
    <StoreLayout>
      <div className="mx-auto max-w-[960px] px-5 py-8">
        {auth.user === undefined || signedIn && res.loading && !res.data ?
        <p className="py-16 text-center text-sm text-neutral-600" aria-busy="true">Loading your order…</p> :
        !signedIn ?
        <div className="mx-auto max-w-md rounded border border-neutral-200 p-6">
            <h1 className="text-2xl font-medium">Sign in to see order {ref}</h1>
            <div className="mt-4">
              <CustomerSignIn intro="Sign in with the email you ordered with." />
            </div>
          </div> :
        res.data ?
        <OrderView order={res.data} reload={res.reload} /> :

        <div className="rounded bg-market-paper px-6 py-16 text-center">
            <h1 className="text-2xl font-medium">Order not found</h1>
            <p className="mt-2 text-sm text-neutral-600">
              {res.error && res.error.status !== 404 ? res.error.message : 'Check the order number in your confirmation message, and that you’re signed in with the number you ordered with.'}
            </p>
            <Link to="/" className="mt-6 inline-flex h-10 items-center rounded-sm bg-market-amber px-5 text-sm font-medium hover:bg-market-amberDark">
              Back to shop
            </Link>
          </div>
        }
      </div>
    </StoreLayout>);

}

function OrderView({ order: o, reload }: {order: ApiOrder;reload: () => Promise<unknown>;}) {
  const paid = isPaid(o.paymentStatus);
  // Keep the page current while something is still moving.
  const live = o.paymentStatus === 'AWAITING_PAYMENT' || o.subOrders.some((s) => !['DELIVERED', 'COMPLETED', 'REJECTED', 'CANCELLED'].includes(s.fulfilmentStatus));
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => void reload(), 15_000);
    return () => clearInterval(t);
  }, [live, reload]);

  return (
    <>
      <p className="text-sm text-neutral-500">Order {o.ref}</p>
      <h1 className="mt-1 text-3xl font-medium">
        {paid ? paidHeading(o) : o.paymentStatus === 'AWAITING_PAYMENT' ? 'Complete your payment' : 'Payment not completed'}
      </h1>
      <p className="mt-1 text-sm text-neutral-600">Placed {formatDateTime(o.createdAt)}</p>

      <div className="mt-6">
        <PaymentPanel order={o} reload={reload} />
      </div>

      <h2 className="mt-10 text-xl font-medium">
        {o.subOrders.length > 1 ? `Your order has ${o.subOrders.length} parts, one per seller` : 'Your items'}
      </h2>
      {o.subOrders.length > 1 && <p className="mt-1 text-sm text-neutral-600">Each seller sends their items separately and you can track each part below.</p>}
      <div className="mt-4 flex flex-col gap-4">
        {o.subOrders.map((so) =>
        <SubOrderCard key={so.ref} sub={so} paid={paid} />
        )}
      </div>

      {paid && <RateItems orderRef={o.ref} />}
      {paid && <SellerMessages orderRef={o.ref} />}

      <div className="mt-8 grid gap-6 sm:grid-cols-2">
        <section className="rounded border border-neutral-200 p-5 text-sm">
          <h2 className="text-base font-medium">Contact and address</h2>
          <p className="mt-3">{o.contact.name}</p>
          <p className="text-neutral-600">{formatPhone(o.contact.phone)}</p>
          <p className="mt-2 text-neutral-600">
            {[o.address.line, o.address.area, o.address.state].filter(Boolean).join(', ')}
          </p>
          {o.contact.whatsappUpdates &&
          <p className="mt-3 flex items-center gap-1.5 text-green-800">
              <MessageCircleIcon className="h-4 w-4" aria-hidden="true" />
              Updates will be sent to this number on WhatsApp.
            </p>
          }
        </section>
        <section className="rounded border border-neutral-200 p-5 text-sm">
          <h2 className="text-base font-medium">Total</h2>
          <dl className="mt-3 space-y-1.5">
            <div className="flex justify-between">
              <dt>Items</dt>
              <dd className="tabular-nums">{formatNaira(naira(o.totals.itemsKobo))}</dd>
            </div>
            <div className="flex justify-between">
              <dt>Delivery</dt>
              <dd className="tabular-nums">{formatNaira(naira(o.totals.deliveryKobo))}</dd>
            </div>
            {o.totals.discountKobo > 0 &&
            <div className="flex justify-between text-emerald-700">
                <dt>Promotions</dt>
                <dd className="tabular-nums">−{formatNaira(naira(o.totals.discountKobo))}</dd>
              </div>
            }
            <div className="flex justify-between pt-1.5 text-base font-semibold">
              <dt>Total</dt>
              <dd className="tabular-nums">{formatNaira(naira(o.totals.grandTotalKobo))}</dd>
            </div>
          </dl>
          {o.refunds.map((r, i) =>
          <p key={i} className="mt-3 rounded-sm bg-market-paper px-3 py-2">{refundText(r)}</p>
          )}
        </section>
      </div>
    </>);

}

function PaymentPanel({ order: o, reload }: {order: ApiOrder;reload: () => Promise<unknown>;}) {
  const now = useNow(5_000);
  const [starting, setStarting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');
  const method = paymentMethods.find((m) => m.id === o.paymentMethod);
  const total = formatNaira(naira(o.totals.grandTotalKobo));
  const checked = useRef(false);

  // Back from the payment page: ask the server, which asks the provider (PRD §11.2).
  // The redirect itself proves nothing, so keep checking briefly while it confirms.
  useEffect(() => {
    if (checked.current || o.paymentStatus !== 'AWAITING_PAYMENT') return;
    checked.current = true;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout>;
    const check = async () => {
      setConfirming(true);
      try {
        const r = await api<{paymentStatus: string;}>(`/orders/${o.ref}/payments/verify`, { method: 'POST', body: {} });
        if (r.paymentStatus !== 'AWAITING_PAYMENT') {
          await reload();
          setConfirming(false);
          return;
        }
      } catch {
        /* try again below */
      }
      if (++tries < 5) timer = setTimeout(() => void check(), 3000);else
      setConfirming(false);
    };
    void check();
    return () => clearTimeout(timer);
  }, [o.ref, o.paymentStatus, reload]);

  const pay = async () => {
    setStarting(true);
    setError('');
    try {
      const r = await api<{authorizationUrl: string;}>(`/orders/${o.ref}/payments`, { method: 'POST', body: {} });
      window.location.assign(r.authorizationUrl);
    } catch (e) {
      setError(errorMessage(e));
      setStarting(false);
      void reload();
    }
  };

  if (isPaid(o.paymentStatus)) {
    return (
      <div className="flex gap-3 rounded border border-green-200 bg-green-50 p-5 text-green-950">
        <CheckCircle2Icon className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
        <div>
          <p className="font-medium">Payment of {total} confirmed</p>
          <p className="mt-1 text-sm">
            Confirmed by our payment partner{o.paidAt ? ` at ${formatDateTime(o.paidAt)}` : ''}. Your sellers have been notified.
          </p>
        </div>
      </div>);

  }

  if (o.paymentStatus === 'LATE_PAYMENT_REVIEW') {
    return (
      <div className="flex gap-3 rounded border border-amber-300 bg-amber-50 p-5 text-amber-950">
        <AlertCircleIcon className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
        <div>
          <p className="font-medium">Your payment arrived after the items were released</p>
          <p className="mt-1 text-sm">We couldn’t hold the items any longer and some sold out. Your money will be refunded in full; you don’t need to do anything.</p>
        </div>
      </div>);

  }

  if (o.paymentStatus === 'PAYMENT_FAILED') {
    return (
      <div className="flex gap-3 rounded border border-neutral-200 bg-market-paper p-5">
        <AlertCircleIcon className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
        <div>
          <p className="font-medium">We didn’t receive your payment in time</p>
          <p className="mt-1 text-sm text-neutral-700">
            Your items were released so other customers can buy them. You haven’t been charged. If money left your account, contact support with order number {o.ref}.
          </p>
          <Link to="/search" className="mt-4 inline-flex h-10 items-center rounded-sm bg-market-amber px-5 text-sm font-medium hover:bg-market-amberDark">
            Shop again
          </Link>
        </div>
      </div>);

  }

  const left = new Date(o.holdUntil).getTime() - now;

  return (
    <div className="rounded border border-market-amber bg-[#fff8e8] p-5" aria-live="polite">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm text-neutral-700">Amount to pay</p>
          <p className="text-3xl font-semibold tabular-nums">{total}</p>
        </div>
        <p className="flex items-center gap-1.5 text-sm font-medium text-amber-900">
          <ClockIcon className="h-4 w-4" aria-hidden="true" />
          Items held for {formatRemaining(left)}
        </p>
      </div>

      {confirming ?
      <p className="mt-5 flex items-center gap-2 text-sm">
          <Loader2Icon className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
          Checking your payment with our payment partner. Please don’t pay again.
        </p> :

      <button
        type="button"
        onClick={() => void pay()}
        disabled={starting}
        className="mt-5 h-12 w-full rounded-sm bg-market-ink px-6 text-sm font-semibold text-white hover:bg-black disabled:opacity-60 sm:w-auto">

          {starting ? 'Opening the payment page…' : `Pay with ${method?.label.toLowerCase() ?? 'card'}`}
        </button>
      }
      {error && <p className="mt-3 text-sm text-red-800">{error}</p>}

      <p className="mt-4 flex items-start gap-1.5 text-xs text-neutral-600">
        <ShieldCheckIcon className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        Your order is confirmed only when our payment partner tells us the payment succeeded, never from a screenshot or redirect.
      </p>
    </div>);

}

function SubOrderCard({ sub: so, paid }: {sub: ApiOrder['subOrders'][number];paid: boolean;}) {
  const closed = so.fulfilmentStatus === 'REJECTED' || so.fulfilmentStatus === 'CANCELLED';
  const [label, tone] = paid || closed ?
  fulfilmentText[so.fulfilmentStatus] ?? [so.fulfilmentStatus.toLowerCase().replace(/_/g, ' '), 'bg-neutral-100'] :
  ['Waiting for payment', 'bg-neutral-100 text-neutral-700'];
  const delivery = paid && so.method === 'DELIVERY' ? deliveryText[so.deliveryStatus] : undefined;
  const reason = so.rejectReason ?? so.cancelReason;

  return (
    <section className="rounded border border-neutral-200" aria-label={`Part from ${so.store.name}`}>
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 bg-market-paper px-4 py-3">
        <p className="flex items-center gap-1.5 text-sm">
          <BadgeCheckIcon className="h-4 w-4 text-market-amberDark" aria-hidden="true" />
          <span className="font-medium">{so.store.name}</span>
          <span className="text-neutral-500">· {so.ref}</span>
        </p>
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${tone}`}>{label}</span>
      </header>
      <ul className="divide-y divide-neutral-100">
        {so.items.map((i, n) =>
        <li key={n} className="flex items-center gap-3 px-4 py-3 text-sm">
            <div className="h-12 w-12 shrink-0 overflow-hidden rounded bg-market-paper">
              {i.imageUrl && <img src={i.imageUrl} alt="" className="h-full w-full object-contain mix-blend-multiply" />}
            </div>
            <span className="min-w-0 flex-1">
              {i.qty} × {i.productName}
              {i.variantName && <span className="text-neutral-500"> ({i.variantName})</span>}
            </span>
            <span className="tabular-nums">{formatNaira(naira(i.lineTotalKobo))}</span>
          </li>
        )}
      </ul>
      <div className="border-t border-neutral-100 px-4 py-3 text-sm text-neutral-600">
        {so.method === 'PICKUP' ?
        `Pickup from ${so.pickupAddress ?? 'the seller'} · free` :
        `Delivery · ${so.etaText ? `${so.etaText} · ` : ''}${formatNaira(naira(so.deliveryFeeKobo))}`}
        {so.discountKobo > 0 && <span className="block text-emerald-700">Promotion · −{formatNaira(naira(so.discountKobo))}</span>}
        {delivery && <span className="block font-medium text-market-ink">{delivery}</span>}
        {so.dispatch &&
        <span className="block">
            With {so.dispatch.courier}
            {so.dispatch.trackingRef ? ` · tracking ${so.dispatch.trackingRef}` : ''}
            {so.dispatch.contact ? ` · ${so.dispatch.contact}` : ''}
          </span>
        }
        {closed && reason && cancelText[reason] && <span className="block">{cancelText[reason]}</span>}
        {so.refunds.map((r, n) =>
        <span key={n} className="mt-1 block rounded-sm bg-market-paper px-2 py-1 text-market-ink">{refundText(r)}</span>
        )}
      </div>
    </section>);

}

/** Headline for a paid order: thanks right after ordering, then what has happened to it. */
function paidHeading(o: ApiOrder) {
  const st = o.subOrders.map((so) => so.fulfilmentStatus);
  const done = (x: string) => x === 'DELIVERED' || x === 'COMPLETED';
  const off = (x: string) => x === 'REJECTED' || x === 'CANCELLED';
  if (st.length && st.every(off)) return 'Order cancelled — you’ll be refunded';
  if (st.length && st.every((x) => done(x) || off(x))) return st.some(off) ? 'Order complete (part refunded)' : 'Your order was delivered';
  if (st.some((x) => x === 'DISPATCHED')) return 'Your order is on its way';
  if (st.some((x) => x === 'READY_FOR_PICKUP')) return 'Your order is ready to collect';
  if (Date.now() - new Date(o.createdAt).getTime() < 86_400_000) return 'Thank you, your order is placed';
  return 'Your order is being prepared';
}
