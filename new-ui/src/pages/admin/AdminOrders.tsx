import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { SearchIcon, ShoppingBagIcon } from 'lucide-react';
import { AdminShell } from '../../components/admin/AdminShell';
import { Pill, type Tone } from '../../components/merchant/OrderBadges';
import { useApi } from '../../hooks/useApi';
import { naira } from '../../lib/api';
import { formatNaira, formatPhone } from '../../lib/format';

type OrderRow = {
  ref: string;
  createdAt: string;
  channel: 'WEB' | 'WHATSAPP';
  customer: string;
  phone: string;
  state: string;
  paymentStatus: string;
  grandTotalKobo: number;
  stores: {ref: string;name: string;fulfilmentStatus: string;}[];
};
type OrderList = {total: number;page: number;pageSize: number;items: OrderRow[];};

type Detail = {
  ref: string;
  createdAt: string;
  channel: string;
  paymentStatus: string;
  paymentMethod: string;
  holdUntil: string;
  paidAt: string | null;
  promoCode: string | null;
  contact: {name: string;phone: string;whatsappUpdates: boolean;};
  address: {state: string;area: string;line: string;instructions: string;};
  totals: {itemsKobo: number;deliveryKobo: number;discountKobo: number;grandTotalKobo: number;};
  customer: {id: string;name: string;email: string | null;phone: string | null;blocked: boolean;} | null;
  subOrders: {
    ref: string;
    store: {slug: string;name: string;};
    method: string;
    deliveryFeeKobo: number;
    discountKobo: number;
    fulfilmentStatus: string;
    deliveryStatus: string | null;
    rejectReason: string | null;
    cancelReason: string | null;
    dispatch: {courier: string;contact: string | null;trackingRef: string | null;} | null;
    refunds: {amountKobo: number;status: string;reason: string;}[];
    items: {productName: string;variantName: string;qty: number;lineTotalKobo: number;}[];
  }[];
  refunds: {amountKobo: number;status: string;reason: string;}[];
  payments: {reference: string;provider: string;amountKobo: number;status: string;createdAt: string;confirmedAt: string | null;}[];
  webhooks: {eventId: string;receivedAt: string;processedAt: string | null;error: string | null;event: string | null;}[];
  timeline: {at: string;subOrderRef: string | null;field: string;from: string | null;to: string;actor: string;note: string | null;}[];
  ledger: {subOrderRef: string | null;type: string;amountKobo: number;status: string;description: string;createdAt: string;}[];
};

const PAYMENT: Record<string, [string, Tone]> = {
  AWAITING_PAYMENT: ['Awaiting payment', 'amber'],
  PAID: ['Paid', 'green'],
  PAYMENT_FAILED: ['Not paid', 'neutral'],
  PARTIALLY_REFUNDED: ['Part refunded', 'blue'],
  REFUNDED: ['Refunded', 'blue'],
  LATE_PAYMENT_REVIEW: ['Late payment: check', 'red']
};
const payPill = (s: string) => {
  const [label, tone] = PAYMENT[s] ?? [words(s), 'neutral' as Tone];
  return <Pill label={label} tone={tone} />;
};
export const words = (s: string) => s.toLowerCase().replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
export const money = (k: number) => formatNaira(naira(k));
export const when = (iso: string) => new Date(iso).toLocaleString('en-NG', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Africa/Lagos' });

/** Admin → Orders: find any order by reference, customer name, phone or email. */
export function AdminOrders() {
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const payment = params.get('payment') ?? '';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const [text, setText] = useState(q);
  useEffect(() => setText(q), [q]);
  const set = (next: Record<string, string>) => setParams((p) => {
    const n = new URLSearchParams(p);
    for (const [k, v] of Object.entries(next)) v ? n.set(k, v) : n.delete(k);
    if (!('page' in next)) n.delete('page');
    return n;
  });
  const query = new URLSearchParams({ page: String(page) });
  if (q) query.set('q', q);
  if (payment) query.set('payment', payment);
  const res = useApi<OrderList>(`/admin/orders?${query.toString()}`);
  const d = res.data;
  const pages = d ? Math.max(1, Math.ceil(d.total / d.pageSize)) : 1;

  return (
    <AdminShell crumbs={[{ label: 'Orders', icon: ShoppingBagIcon }]}>
      <h1 className="text-2xl font-semibold tracking-tight">Orders</h1>
      <p className="mt-1 text-sm text-neutral-600">Find any order by its number (WT-… or a store’s WT-…-A), the customer’s name, phone or email.</p>

      <div className="mt-5 flex flex-wrap gap-2">
        <form className="relative min-w-0 flex-1" onSubmit={(e) => {e.preventDefault();set({ q: text.trim() });}}>
          <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" aria-hidden="true" />
          <label htmlFor="orders-q" className="sr-only">Search orders</label>
          <input id="orders-q" type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="WT-261212-K7Q2M9, 0803…, name or email" className="h-10 w-full rounded-lg border border-line bg-white pl-9 pr-3 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20" />
        </form>
        <label htmlFor="orders-pay" className="sr-only">Payment status</label>
        <select id="orders-pay" value={payment} onChange={(e) => set({ payment: e.target.value })} className="h-10 rounded-lg border border-line bg-white px-3 text-sm">
          <option value="">Any payment status</option>
          {Object.entries(PAYMENT).map(([k, [label]]) => <option key={k} value={k}>{label}</option>)}
        </select>
      </div>

      <div className="mt-4">
        {res.error ?
        <p role="alert" className="rounded-2xl border border-red-200 bg-red-50 px-6 py-6 text-sm text-red-800">{res.error.message}</p> :
        !d ?
        <p className="rounded-2xl border border-line bg-white px-6 py-16 text-center text-sm text-neutral-600" aria-busy="true">Loading…</p> :
        d.items.length === 0 ?
        <p className="rounded-2xl border border-dashed border-neutral-300 bg-white px-6 py-16 text-center text-sm text-neutral-600">{q ? `No order matches “${q}”.` : 'No orders yet.'}</p> :

        <>
            <p className="mb-2 text-sm text-neutral-600">{d.total} {d.total === 1 ? 'order' : 'orders'}</p>
            <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-white">
              {d.items.map((o) =>
            <li key={o.ref}>
                  <Link to={`/admin/orders/${o.ref}`} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 hover:bg-canvas/60">
                    <span className="min-w-0">
                      <span className="block font-mono text-sm font-medium">{o.ref}</span>
                      <span className="block text-xs text-neutral-500">{o.customer} · {formatPhone(o.phone)} · {o.state} · {when(o.createdAt)}{o.channel === 'WHATSAPP' ? ' · WhatsApp' : ''}</span>
                      <span className="block truncate text-xs text-neutral-500">{o.stores.map((s) => `${s.name} (${words(s.fulfilmentStatus)})`).join(', ')}</span>
                    </span>
                    <span className="flex items-center gap-3">
                      {payPill(o.paymentStatus)}
                      <span className="w-24 text-right text-sm tabular-nums">{money(o.grandTotalKobo)}</span>
                    </span>
                  </Link>
                </li>
            )}
            </ul>
            {pages > 1 &&
          <nav aria-label="Pages" className="mt-4 flex items-center justify-between">
                <button type="button" disabled={page <= 1} onClick={() => set({ page: String(page - 1) })} className="h-9 rounded-lg border border-line bg-white px-3 text-sm font-medium disabled:opacity-40">← Previous</button>
                <span className="text-sm text-neutral-600">Page {page} of {pages}</span>
                <button type="button" disabled={page >= pages} onClick={() => set({ page: String(page + 1) })} className="h-9 rounded-lg border border-line bg-white px-3 text-sm font-medium disabled:opacity-40">Next →</button>
              </nav>
          }
          </>
        }
      </div>
    </AdminShell>);

}

function Card({ title, children }: {title: string;children: React.ReactNode;}) {
  return (
    <section className="rounded-2xl border border-line bg-white p-4">
      <h2 className="text-sm font-semibold">{title}</h2>
      <div className="mt-2 text-sm">{children}</div>
    </section>);

}

/** Admin → Orders → one order: everything about it in one place. */
export function AdminOrder() {
  const { ref = '' } = useParams();
  const res = useApi<Detail>(`/admin/orders/${encodeURIComponent(ref)}`);
  const d = res.data;

  return (
    <AdminShell crumbs={[{ label: 'Orders', icon: ShoppingBagIcon, to: '/admin/orders' }, { label: ref }]} wide>
      <Link to="/admin/orders" className="text-sm text-neutral-600 hover:text-ink">← All orders</Link>
      {res.error ?
      <p role="alert" className="mt-4 rounded-2xl border border-red-200 bg-red-50 px-6 py-6 text-sm text-red-800">{res.error.message}</p> :
      !d ?
      <p className="mt-4 rounded-2xl border border-line bg-white px-6 py-16 text-center text-sm text-neutral-600" aria-busy="true">Loading…</p> :

      <>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <h1 className="font-mono text-2xl font-semibold tracking-tight">{d.ref}</h1>
            {payPill(d.paymentStatus)}
          </div>
          <p className="mt-1 text-sm text-neutral-600">Placed {when(d.createdAt)} on {d.channel === 'WHATSAPP' ? 'WhatsApp' : 'the website'} · {words(d.paymentMethod)}{d.paidAt ? ` · paid ${when(d.paidAt)}` : ''}{d.promoCode ? ` · code ${d.promoCode}` : ''}</p>

          <div className="mt-5 grid gap-4 lg:grid-cols-[1fr_340px]">
            <div className="flex min-w-0 flex-col gap-4">
              {d.subOrders.map((so) =>
            <Card key={so.ref} title={`${so.store.name} · ${so.ref}`}>
                  <p className="flex flex-wrap gap-2">
                    <Pill label={words(so.fulfilmentStatus)} tone={so.fulfilmentStatus === 'REJECTED' || so.fulfilmentStatus === 'CANCELLED' ? 'red' : so.fulfilmentStatus === 'DELIVERED' || so.fulfilmentStatus === 'COMPLETED' ? 'green' : 'amber'} />
                    {so.deliveryStatus && <Pill label={`Delivery: ${words(so.deliveryStatus)}`} tone="neutral" />}
                    <Pill label={so.method === 'PICKUP' ? 'Pickup' : `Delivery ${money(so.deliveryFeeKobo)}`} tone="neutral" />
                  </p>
                  <ul className="mt-2 divide-y divide-line">
                    {so.items.map((i, n) =>
                <li key={n} className="flex justify-between gap-3 py-1.5">
                        <span>{i.qty} × {i.productName}{i.variantName && i.variantName !== 'Default' ? ` (${i.variantName})` : ''}</span>
                        <span className="tabular-nums">{money(i.lineTotalKobo)}</span>
                      </li>
                )}
                  </ul>
                  {so.discountKobo > 0 && <p className="text-emerald-700">Promotion −{money(so.discountKobo)}</p>}
                  {so.dispatch && <p className="mt-1 text-neutral-600">With {so.dispatch.courier}{so.dispatch.trackingRef ? ` · ${so.dispatch.trackingRef}` : ''}{so.dispatch.contact ? ` · ${so.dispatch.contact}` : ''}</p>}
                  {(so.rejectReason || so.cancelReason) && <p className="mt-1 text-red-700">{so.rejectReason ? `Rejected: ${words(so.rejectReason)}` : `Cancelled: ${words(so.cancelReason!)}`}</p>}
                  {so.refunds.map((r, n) => <p key={n} className="mt-1 text-neutral-700">Refund {money(r.amountKobo)} · {words(r.status)} · {words(r.reason)}</p>)}
                </Card>
            )}

              <Card title="Timeline">
                <ol className="flex flex-col gap-1.5">
                  {d.timeline.map((e, n) =>
                <li key={n} className="flex flex-wrap gap-x-2 text-neutral-700">
                      <span className="w-32 shrink-0 text-xs text-neutral-500">{when(e.at)}</span>
                      <span>{e.subOrderRef ? <span className="font-mono text-xs">{e.subOrderRef.slice(-1)}</span> : 'Order'} · {words(e.field)}: {e.from ? `${words(e.from)} → ` : ''}<strong className="font-medium">{words(e.to)}</strong> <span className="text-neutral-500">by {words(e.actor)}{e.note ? ` — ${e.note}` : ''}</span></span>
                    </li>
                )}
                </ol>
              </Card>

              <Card title="Store money (ledger)">
                {d.ledger.length === 0 ? <p className="text-neutral-600">Nothing yet: entries appear when payment is confirmed.</p> :
              <table className="w-full text-left">
                    <thead><tr className="text-xs text-neutral-500"><th className="py-1 font-medium">Store order</th><th className="font-medium">Type</th><th className="font-medium">Status</th><th className="text-right font-medium">Amount</th></tr></thead>
                    <tbody>
                      {d.ledger.map((l, n) =>
                  <tr key={n} className="border-t border-line" title={l.description}>
                          <td className="py-1.5 font-mono text-xs">{l.subOrderRef}</td>
                          <td>{words(l.type)}</td>
                          <td>{words(l.status)}</td>
                          <td className="text-right tabular-nums">{l.amountKobo < 0 ? '−' : ''}{money(Math.abs(l.amountKobo))}</td>
                        </tr>
                  )}
                    </tbody>
                  </table>
              }
              </Card>
            </div>

            <div className="flex flex-col gap-4">
              <Card title="Customer">
                <p className="font-medium">{d.contact.name}</p>
                <p className="text-neutral-600">{formatPhone(d.contact.phone)}{d.customer?.email ? ` · ${d.customer.email}` : ''}</p>
                <p className="mt-1 text-neutral-600">{[d.address.line, d.address.area, d.address.state].filter(Boolean).join(', ')}</p>
                {d.address.instructions && <p className="text-xs text-neutral-500">“{d.address.instructions}”</p>}
                {d.customer &&
              <p className="mt-2 flex items-center gap-2">
                    {d.customer.blocked && <Pill label="Blocked" tone="red" />}
                    <Link to={`/admin/customers/${d.customer.id}`} className="text-brand-dark hover:underline">Customer account →</Link>
                  </p>
              }
              </Card>
              <Card title="Totals">
                <dl className="flex flex-col gap-1">
                  <div className="flex justify-between"><dt>Items</dt><dd className="tabular-nums">{money(d.totals.itemsKobo)}</dd></div>
                  <div className="flex justify-between"><dt>Delivery</dt><dd className="tabular-nums">{money(d.totals.deliveryKobo)}</dd></div>
                  {d.totals.discountKobo > 0 && <div className="flex justify-between text-emerald-700"><dt>Promotions</dt><dd className="tabular-nums">−{money(d.totals.discountKobo)}</dd></div>}
                  <div className="flex justify-between border-t border-line pt-1 font-semibold"><dt>Total</dt><dd className="tabular-nums">{money(d.totals.grandTotalKobo)}</dd></div>
                </dl>
              </Card>
              <Card title="Payments">
                {d.payments.length === 0 ? <p className="text-neutral-600">No payment started.</p> :
              <ul className="flex flex-col gap-2">
                    {d.payments.map((p) =>
                <li key={p.reference}>
                        <span className="block font-mono text-xs">{p.reference}</span>
                        <span className="block text-xs text-neutral-600">{words(p.provider)} · {money(p.amountKobo)} · {words(p.status)} · {when(p.confirmedAt ?? p.createdAt)}</span>
                      </li>
                )}
                  </ul>
              }
                {d.webhooks.length > 0 &&
              <>
                    <h3 className="mt-3 text-xs font-medium text-neutral-500">Paystack messages</h3>
                    <ul className="mt-1 flex flex-col gap-1 text-xs">
                      {d.webhooks.map((w) =>
                  <li key={w.eventId} className={w.error ? 'text-red-700' : 'text-neutral-600'}>
                          {w.event ?? 'event'} · {when(w.receivedAt)} · {w.error ? `failed: ${w.error}` : w.processedAt ? 'handled' : 'not handled yet'}
                        </li>
                  )}
                    </ul>
                  </>
              }
              </Card>
              {d.refunds.length > 0 &&
            <Card title="Whole-order refunds">
                  {d.refunds.map((r, n) => <p key={n}>{money(r.amountKobo)} · {words(r.status)} · {words(r.reason)}</p>)}
                  <Link to="/admin/refunds" className="mt-1 inline-block text-brand-dark hover:underline">Refunds queue →</Link>
                </Card>
            }
            </div>
          </div>
        </>
      }
    </AdminShell>);

}
