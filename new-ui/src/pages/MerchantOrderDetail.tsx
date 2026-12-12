import { useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertCircleIcon,
  ArrowLeftIcon,
  CheckCircle2Icon,
  GlobeIcon,
  LockIcon,
  MapPinIcon,
  MessageCircleIcon,
  PhoneIcon,
  ShoppingBagIcon,
  StoreIcon,
  TruckIcon } from
'lucide-react';
import { PortalSidebar } from '../components/portal/PortalSidebar';
import { PortalHeader } from '../components/portal/PortalHeader';
import { AcceptCountdown, DeliveryPill, FulfilmentPill, PaymentPill } from '../components/merchant/OrderBadges';
import {
  canSeeFullCustomer,
  cancelReasonLabels,
  orderSubtotal,
  orderTotal,
  rejectReasons,
  type MerchantOrder,
  type RejectReason } from
'../data/merchantOrders';
import { formatNaira } from '../lib/format';
import { formatDateTime, useNow } from '../hooks/useNow';
import { MerchantOrderProvider, useMerchantOrders } from '../state/MerchantOrdersStore';

export function MerchantOrderDetail() {
  const { id } = useParams();
  return (
    <MerchantOrderProvider key={id} orderRef={id ?? ''}>
      <MerchantOrderPage id={id} />
    </MerchantOrderProvider>);

}

function MerchantOrderPage({ id }: {id?: string;}) {
  const { orders, loading, loadError } = useMerchantOrders();
  const order = orders.find((o) => o.id === id);

  return (
    <div className="flex min-h-screen w-full bg-canvas font-sans text-ink">
      <PortalSidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <PortalHeader crumbs={[{ label: 'Orders', to: '/merchant/orders', icon: ShoppingBagIcon }, { label: order?.ref ?? 'Not found' }]} />
        <main className="mx-auto w-full max-w-6xl flex-1 p-4 sm:p-6">
          <Link to="/merchant/orders" className="inline-flex items-center gap-1.5 text-sm text-neutral-600 hover:text-ink">
            <ArrowLeftIcon className="h-4 w-4" aria-hidden="true" />
            Orders
          </Link>
          {order ?
          <OrderView order={order} /> :
          loading ?
          <p className="mt-4 rounded-2xl border border-line bg-white px-6 py-16 text-center text-sm text-neutral-600" aria-busy="true">Loading order…</p> :
          loadError && loadError.status !== 404 ?
          <p role="alert" className="mt-4 rounded-2xl border border-red-200 bg-red-50 px-6 py-8 text-center text-sm text-red-800">{loadError.message}</p> :

          <div className="mt-4 rounded-2xl border border-dashed border-neutral-300 bg-white px-6 py-16 text-center">
              <h1 className="text-lg font-semibold">Order not found</h1>
              <p className="mt-1 text-sm text-neutral-600">It may belong to another store, or the link is wrong.</p>
            </div>
          }
        </main>
      </div>
    </div>);

}

function OrderView({ order: o }: {order: MerchantOrder;}) {
  const now = useNow(15_000);
  return (
    <>
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">{o.ref}</h1>
        <FulfilmentPill status={o.fulfilment} />
        <Link to={`/merchant/help?new=1&order=${encodeURIComponent(o.ref)}`} className="ml-auto text-sm font-medium text-brand-dark hover:underline">Get help with this order</Link>
      </div>
      <p className="mt-1 text-sm text-neutral-600">
        {o.channel === 'whatsapp' ?
        <MessageCircleIcon className="mr-1.5 inline h-4 w-4 align-[-3px] text-[#128C4B]" aria-hidden="true" /> :
        <GlobeIcon className="mr-1.5 inline h-4 w-4 align-[-3px]" aria-hidden="true" />}
        Placed {formatDateTime(o.placedAt)} on {o.channel === 'whatsapp' ? 'WhatsApp' : 'the website'} · Customer order {o.parentRef}
      </p>

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex min-w-0 flex-col gap-6">
          {/* Keyed so any open form closes once the status changes. */}
          <ActionError />
          <ActionPanel key={`${o.fulfilment}-${o.delivery}`} order={o} now={now} />
          <ItemsCard order={o} />
          <TimelineCard order={o} />
        </div>
        <div className="flex flex-col gap-6">
          <StatusCard order={o} />
          <CustomerCard order={o} />
        </div>
      </div>
    </>);

}

/* ---------- Actions ---------- */

/** Why the server refused the last step (e.g. the acceptance window closed). */
function ActionError() {
  const { actionError } = useMerchantOrders();
  if (!actionError) return null;
  return (
    <p role="alert" className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
      <AlertCircleIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      {actionError}
    </p>);

}

const btnPrimary =
'inline-flex h-10 items-center justify-center rounded-lg bg-brand-dark px-4 text-sm font-medium text-white hover:bg-brand focus:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50';
const btnSecondary =
'inline-flex h-10 items-center justify-center rounded-lg border border-line bg-white px-4 text-sm font-medium text-ink hover:bg-canvas focus:outline-none focus-visible:ring-2 focus-visible:ring-brand';
const btnDanger =
'inline-flex h-10 items-center justify-center rounded-lg border border-red-200 bg-white px-4 text-sm font-medium text-red-700 hover:bg-red-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-400';
const inputCls =
'h-10 w-full rounded-lg border border-line bg-white px-3 text-sm text-ink placeholder:text-neutral-400 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20';

function ActionPanel({ order: o, now }: {order: MerchantOrder;now: number;}) {
  const s = useMerchantOrders();
  const [mode, setMode] = useState<'none' | 'reject' | 'dispatch' | 'failed'>('none');

  const shell = (tone: 'amber' | 'brand' | 'red' | 'neutral', children: ReactNode) =>
  <section
    aria-label="Next step"
    className={`rounded-2xl border p-5 ${
    tone === 'amber' ?
    'border-amber-200 bg-amber-50/60' :
    tone === 'brand' ?
    'border-brand/30 bg-brand-soft/60' :
    tone === 'red' ?
    'border-red-200 bg-red-50/60' :
    'border-line bg-white'}`
    }>

      {children}
    </section>;


  if (o.fulfilment === 'pending_acceptance') {
    if (mode === 'reject') return shell('red', <RejectForm order={o} onCancel={() => setMode('none')} />);
    return shell(
      'amber',
      <>
        <h2 className="text-base font-semibold">Accept this order?</h2>
        <p className="mt-1 text-sm text-neutral-700">
          The customer has paid. Accept only if you can supply every item and {o.method === 'pickup' ? 'have it ready for pickup' : 'deliver to the address'}.
        </p>
        <div className="mt-3"><AcceptCountdown acceptBy={o.acceptBy} now={now} /></div>
        <p className="mt-1 text-xs text-neutral-600">If you don’t respond in time, the order is cancelled and the customer is refunded. This counts against your store.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" className={btnPrimary} disabled={s.busy} onClick={() => s.accept(o.id)}>Accept order</button>
          <button type="button" className={btnDanger} onClick={() => setMode('reject')}>Reject…</button>
        </div>
      </>
    );
  }

  if (o.fulfilment === 'accepted' || o.fulfilment === 'preparing') {
    if (mode === 'dispatch') return shell('brand', <DispatchForm order={o} onCancel={() => setMode('none')} />);
    return shell(
      'brand',
      <>
        <h2 className="text-base font-semibold">{o.method === 'pickup' ? 'Prepare for pickup' : 'Prepare and dispatch'}</h2>
        <p className="mt-1 text-sm text-neutral-700">
          {o.method === 'pickup' ?
          'Pack the items, then tell the customer the order is ready to collect.' :
          'Pack the items, then record who is delivering so the customer can track it.'}
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          {o.method === 'pickup' ?
          <button type="button" className={btnPrimary} disabled={s.busy} onClick={() => s.markReadyForPickup(o.id)}>Mark ready for pickup</button> :

          <button type="button" className={btnPrimary} onClick={() => setMode('dispatch')}>Mark as dispatched…</button>
          }
          {o.fulfilment === 'accepted' &&
          <button type="button" className={btnSecondary} disabled={s.busy} onClick={() => s.startPreparing(o.id)}>Mark as preparing</button>
          }
        </div>
      </>
    );
  }

  if (o.fulfilment === 'ready_for_pickup') {
    return shell(
      'brand',
      <>
        <h2 className="text-base font-semibold">Waiting for the customer to collect</h2>
        <p className="mt-1 text-sm text-neutral-700">Check the customer’s order number before handing over the items.</p>
        <div className="mt-4">
          <button type="button" className={btnPrimary} disabled={s.busy} onClick={() => window.confirm(`Confirm the customer has collected order ${o.id}? They’ll be told and can then review it. This can’t be undone.`) && s.markDelivered(o.id)}>Mark as collected</button>
        </div>
      </>
    );
  }

  if (o.fulfilment === 'dispatched') {
    if (mode === 'failed') return shell('red', <FailedAttemptForm order={o} onCancel={() => setMode('none')} />);
    const failed = o.delivery === 'failed_attempt';
    return shell(
      failed ? 'red' : 'brand',
      <>
        <h2 className="text-base font-semibold">{failed ? 'Delivery attempt failed' : 'On the way to the customer'}</h2>
        <p className="mt-1 text-sm text-neutral-700">
          {failed ?
          'Contact the customer to arrange another attempt. If they can’t be reached, contact WakaTrade support.' :
          `With ${o.dispatch?.courier ?? 'courier'}${o.dispatch?.trackingRef ? ` · tracking ${o.dispatch.trackingRef}` : ''}.`}
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" className={btnPrimary} disabled={s.busy} onClick={() => window.confirm(`Confirm order ${o.id} has been delivered to the customer? They’ll be told and can then review it. This can’t be undone.`) && s.markDelivered(o.id)}>Mark as delivered</button>
          {failed ?
          <button type="button" className={btnSecondary} disabled={s.busy} onClick={() => s.retryDelivery(o.id)}>Out for delivery again</button> :

          <button type="button" className={btnSecondary} onClick={() => setMode('failed')}>Report failed attempt…</button>
          }
        </div>
      </>
    );
  }

  if (o.fulfilment === 'rejected' || o.fulfilment === 'cancelled') {
    const reason =
    o.fulfilment === 'rejected' ?
    `You rejected this order: ${rejectReasons.find((r) => r.id === o.rejectReason)?.label ?? 'no reason given'}.` :
    o.cancelReason ?
    `${cancelReasonLabels[o.cancelReason]}.` :
    'This order was cancelled.';
    return shell(
      'neutral',
      <>
        <h2 className="text-base font-semibold">No action needed</h2>
        <p className="mt-1 text-sm text-neutral-700">{reason}</p>
        {o.refund &&
        <p className="mt-1 text-sm text-neutral-700">
            Refund of {formatNaira(o.refund.amount)} to the customer {o.refund.status === 'completed' ? 'is complete' : 'is in progress'}. Reserved stock has been released.
          </p>
        }
      </>
    );
  }

  return shell(
    'neutral',
    <p className="flex items-center gap-2 text-sm text-neutral-700">
      <CheckCircle2Icon className="h-4 w-4 text-brand-dark" aria-hidden="true" />
      {o.fulfilment === 'completed' ?
      'Completed. The return window has closed, so this order is ready for settlement.' :
      'Delivered. The order completes once the return window closes.'}
    </p>
  );
}

function RejectForm({ order: o, onCancel }: {order: MerchantOrder;onCancel: () => void;}) {
  const { reject } = useMerchantOrders();
  const [reason, setReason] = useState<RejectReason | ''>('');
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const noteRequired = reason === 'other';
  const errors = {
    reason: tried && !reason ? 'Choose a reason.' : '',
    note: tried && noteRequired && !note.trim() ? 'Explain why you’re rejecting this order.' : ''
  };

  const submit = () => {
    setTried(true);
    if (!reason || noteRequired && !note.trim()) return;
    reject(o.id, reason, note);
  };

  return (
    <>
      <h2 className="text-base font-semibold text-red-800">Reject this order</h2>
      <p className="mt-1 text-sm text-neutral-700">
        The customer is refunded {formatNaira(orderTotal(o))} automatically and sees your reason. Rejections count against your store.
      </p>
      <fieldset className="mt-4" aria-describedby={errors.reason ? 'reject-reason-error' : undefined}>
        <legend className="text-sm font-medium">Reason</legend>
        <div className="mt-2 flex flex-col gap-2">
          {rejectReasons.map((r) =>
          <label key={r.id} className="flex cursor-pointer items-center gap-2.5 text-sm">
              <input type="radio" name="reject-reason" value={r.id} checked={reason === r.id} onChange={() => setReason(r.id)} className="h-4 w-4 accent-red-600" />
              {r.label}
            </label>
          )}
        </div>
        {errors.reason && <FieldError id="reject-reason-error">{errors.reason}</FieldError>}
      </fieldset>
      <div className="mt-4">
        <label htmlFor="reject-note" className="text-sm font-medium">
          Note to customer {noteRequired ? '' : <span className="font-normal text-neutral-600">(optional)</span>}
        </label>
        <textarea
          id="reject-note"
          rows={2}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          aria-invalid={errors.note ? true : undefined}
          aria-describedby={errors.note ? 'reject-note-error' : undefined}
          className={`${inputCls} mt-1.5 h-auto py-2`} />

        {errors.note && <FieldError id="reject-note-error">{errors.note}</FieldError>}
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={submit}
          className="inline-flex h-10 items-center rounded-lg bg-red-700 px-4 text-sm font-medium text-white hover:bg-red-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-400 focus-visible:ring-offset-2">

          Reject and refund customer
        </button>
        <button type="button" className={btnSecondary} onClick={onCancel}>Go back</button>
      </div>
    </>);

}

function DispatchForm({ order: o, onCancel }: {order: MerchantOrder;onCancel: () => void;}) {
  const { dispatch } = useMerchantOrders();
  const [courier, setCourier] = useState('');
  const [contact, setContact] = useState('');
  const [trackingRef, setTrackingRef] = useState('');
  const [tried, setTried] = useState(false);
  const courierError = tried && !courier.trim() ? 'Enter the courier company or rider’s name.' : '';

  const submit = () => {
    setTried(true);
    if (!courier.trim()) return;
    dispatch(o.id, { courier: courier.trim(), contact: contact.trim() || undefined, trackingRef: trackingRef.trim() || undefined });
  };

  return (
    <>
      <h2 className="text-base font-semibold">Dispatch details</h2>
      <p className="mt-1 text-sm text-neutral-700">The customer gets these details on WhatsApp so they can follow their delivery.</p>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <label htmlFor="dispatch-courier" className="text-sm font-medium">Courier or rider</label>
          <input
            id="dispatch-courier"
            value={courier}
            onChange={(e) => setCourier(e.target.value)}
            placeholder="e.g. GIG Logistics, or your rider’s name"
            aria-invalid={courierError ? true : undefined}
            aria-describedby={courierError ? 'dispatch-courier-error' : undefined}
            className={`${inputCls} mt-1.5`} />

          {courierError && <FieldError id="dispatch-courier-error">{courierError}</FieldError>}
        </div>
        <div>
          <label htmlFor="dispatch-contact" className="text-sm font-medium">
            Rider phone <span className="font-normal text-neutral-600">(optional)</span>
          </label>
          <input id="dispatch-contact" inputMode="tel" value={contact} onChange={(e) => setContact(e.target.value)} placeholder="+234…" className={`${inputCls} mt-1.5`} />
        </div>
        <div>
          <label htmlFor="dispatch-tracking" className="text-sm font-medium">
            Tracking number <span className="font-normal text-neutral-600">(optional)</span>
          </label>
          <input id="dispatch-tracking" value={trackingRef} onChange={(e) => setTrackingRef(e.target.value)} className={`${inputCls} mt-1.5`} />
        </div>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" className={btnPrimary} onClick={submit}>Confirm dispatch</button>
        <button type="button" className={btnSecondary} onClick={onCancel}>Go back</button>
      </div>
    </>);

}

function FailedAttemptForm({ order: o, onCancel }: {order: MerchantOrder;onCancel: () => void;}) {
  const { reportFailedAttempt } = useMerchantOrders();
  const [note, setNote] = useState('');
  return (
    <>
      <h2 className="text-base font-semibold text-red-800">Report a failed delivery attempt</h2>
      <label htmlFor="failed-note" className="mt-3 block text-sm font-medium">What happened?</label>
      <textarea
        id="failed-note"
        rows={2}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="e.g. Customer not reachable on phone"
        className={`${inputCls} mt-1.5 h-auto py-2`} />

      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" className={btnPrimary} onClick={() => reportFailedAttempt(o.id, note)}>Report attempt</button>
        <button type="button" className={btnSecondary} onClick={onCancel}>Go back</button>
      </div>
    </>);

}

function FieldError({ id, children }: {id: string;children: ReactNode;}) {
  return (
    <p id={id} className="mt-1.5 flex items-start gap-1.5 text-sm text-red-700">
      <AlertCircleIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      {children}
    </p>);

}

/* ---------- Read-only cards ---------- */

function Card({ title, children }: {title: string;children: ReactNode;}) {
  return (
    <section className="rounded-2xl border border-line bg-white p-5">
      <h2 className="text-base font-semibold">{title}</h2>
      <div className="mt-4">{children}</div>
    </section>);

}

function ItemsCard({ order: o }: {order: MerchantOrder;}) {
  return (
    <Card title={`Items (${o.items.length})`}>
      <ul className="divide-y divide-line">
        {o.items.map((i) =>
        <li key={i.variantId} className="flex gap-3 py-3 first:pt-0">
            <div className="h-14 w-14 shrink-0 overflow-hidden rounded-lg bg-tile">
              <img src={i.image} alt="" className="h-full w-full object-contain mix-blend-multiply" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="font-medium">{i.name}</p>
              <p className="mt-0.5 text-xs text-neutral-600">
                {i.variantName && `${i.variantName} · `}
                {i.sku}
              </p>
              <p className="mt-1 text-sm text-neutral-700">
                {i.qty} × {formatNaira(i.unitPrice)}
              </p>
            </div>
            <p className="whitespace-nowrap font-medium">{formatNaira(i.qty * i.unitPrice)}</p>
          </li>
        )}
      </ul>
      <dl className="mt-2 space-y-1.5 border-t border-line pt-4 text-sm">
        <Row label="Items">{formatNaira(orderSubtotal(o))}</Row>
        <Row label={o.method === 'pickup' ? 'Delivery (pickup)' : 'Delivery fee'}>{formatNaira(o.deliveryFee)}</Row>
        {o.discount > 0 && <Row label="WakaTrade discount">−{formatNaira(o.discount)}</Row>}
        <Row label="Customer paid" strong>{formatNaira(orderTotal(o))}</Row>
      </dl>
      <p className="mt-3 text-xs text-neutral-600">Prices are fixed at the time of order. Commission and your payout appear in Finance.</p>
    </Card>);

}

function Row({ label, strong, children }: {label: string;strong?: boolean;children: ReactNode;}) {
  return (
    <div className={`flex justify-between gap-4 ${strong ? 'pt-1.5 text-base font-semibold' : 'text-neutral-700'}`}>
      <dt>{label}</dt>
      <dd className="tabular-nums">{children}</dd>
    </div>);

}

function StatusCard({ order: o }: {order: MerchantOrder;}) {
  return (
    <Card title="Status">
      <dl className="space-y-3 text-sm">
        <div className="flex items-center justify-between gap-3">
          <dt className="text-neutral-600">Payment</dt>
          <dd><PaymentPill status={o.payment} /></dd>
        </div>
        <div className="flex items-center justify-between gap-3">
          <dt className="text-neutral-600">Your fulfilment</dt>
          <dd><FulfilmentPill status={o.fulfilment} /></dd>
        </div>
        <div className="flex items-center justify-between gap-3">
          <dt className="text-neutral-600">Delivery</dt>
          <dd><DeliveryPill status={o.delivery} method={o.method} /></dd>
        </div>
        {o.refund &&
        <div className="flex items-center justify-between gap-3 border-t border-line pt-3">
            <dt className="text-neutral-600">Refund</dt>
            <dd className="text-right">
              {formatNaira(o.refund.amount)} · {o.refund.status === 'completed' ? 'Completed' : 'In progress'}
            </dd>
          </div>
        }
      </dl>
    </Card>);

}

function CustomerCard({ order: o }: {order: MerchantOrder;}) {
  const full = canSeeFullCustomer(o);
  return (
    <Card title={o.method === 'pickup' ? 'Customer (pickup)' : 'Customer and delivery'}>
      <div className="flex items-center justify-between gap-3">
        <p className="font-medium">{o.customer.name}</p>
        {/* Through WakaTrade: the customer gets it on WhatsApp; neither side sees the other's number. */}
        <Link to={`/merchant/messages?order=${encodeURIComponent(o.ref)}`} className="inline-flex h-8 items-center rounded-lg border border-line px-3 text-xs font-medium hover:bg-canvas">
          Message customer
        </Link>
      </div>
      <ul className="mt-3 space-y-2.5 text-sm text-neutral-700">
        <li className="flex gap-2">
          <PhoneIcon className="mt-0.5 h-4 w-4 shrink-0 text-neutral-500" aria-hidden="true" />
          {full ?
          <a href={`tel:${o.customer.phone.replace(/\s/g, '')}`} className="text-brand-dark underline-offset-2 hover:underline">
              {o.customer.phone}
            </a> :

          <span>{o.customer.phone}</span>
          }
        </li>
        <li className="flex gap-2">
          {o.method === 'pickup' ?
          <StoreIcon className="mt-0.5 h-4 w-4 shrink-0 text-neutral-500" aria-hidden="true" /> :
          <MapPinIcon className="mt-0.5 h-4 w-4 shrink-0 text-neutral-500" aria-hidden="true" />}
          <span>
            {o.method === 'pickup' ?
            `Collecting from your store · customer is in ${o.customer.area}, ${o.customer.city}` :
            full ?
            o.customer.address :
            `${o.customer.area}, ${o.customer.city}`}
          </span>
        </li>
        {full && o.customer.instructions &&
        <li className="rounded-lg bg-canvas px-3 py-2 text-sm">“{o.customer.instructions}”</li>
        }
        {o.dispatch &&
        <li className="flex gap-2">
            <TruckIcon className="mt-0.5 h-4 w-4 shrink-0 text-neutral-500" aria-hidden="true" />
            <span>
              {o.dispatch.courier}
              {o.dispatch.contact && ` · ${o.dispatch.contact}`}
              {o.dispatch.trackingRef && ` · ${o.dispatch.trackingRef}`}
            </span>
          </li>
        }
      </ul>
      {!full &&
      <p className="mt-4 flex items-start gap-1.5 text-xs text-neutral-600">
          <LockIcon className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {o.fulfilment === 'pending_acceptance' ?
        'Full address and phone number are shown once you accept the order.' :
        'Contact details are hidden because this order is closed.'}
        </p>
      }
    </Card>);

}

function TimelineCard({ order: o }: {order: MerchantOrder;}) {
  const entries = [...o.history].reverse();
  return (
    <Card title="Activity">
      <ol className="relative space-y-4 border-l border-line pl-5">
        {entries.map((h, i) =>
        <li key={`${h.at}-${i}`} className="relative">
            <span
            className={`absolute -left-[25px] top-1 h-2.5 w-2.5 rounded-full ring-4 ring-white ${i === 0 ? 'bg-brand' : 'bg-neutral-300'}`}
            aria-hidden="true" />

            <p className="text-sm font-medium">{h.label}</p>
            <p className="text-xs text-neutral-600">
              {formatDateTime(h.at)} · {h.actor}
            </p>
            {h.note && <p className="mt-1 text-sm text-neutral-700">{h.note}</p>}
          </li>
        )}
      </ol>
    </Card>);

}
