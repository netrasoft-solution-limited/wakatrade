import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangleIcon, PackageCheckIcon, SearchIcon, StoreIcon, TruckIcon } from 'lucide-react';
import { PortalHeader } from '../components/portal/PortalHeader';
import { PortalSidebar } from '../components/portal/PortalSidebar';
import { LoadProblem } from '../components/storefront/LoadState';
import { useApi } from '../hooks/useApi';
import { formatDateTime } from '../hooks/useNow';
import { api, errorMessage } from '../lib/api';
import { formatNaira, formatPhone } from '../lib/format';

type Tab = 'dispatch' | 'transit' | 'problems' | 'pickup' | 'delivered';

type Shipment = {
  ref: string;
  method: 'DELIVERY' | 'PICKUP';
  fulfilmentStatus: string;
  deliveryStatus: string;
  customer: {name: string;phone: string | null;area: string;state: string;};
  courier: string | null;
  courierContact: string | null;
  trackingRef: string | null;
  etaText: string | null;
  acceptedAt: string | null;
  dispatchedAt: string | null;
  deliveredAt: string | null;
  daysWaiting: number;
  failedAttempts: number;
  lastFailureNote: string | null;
  units: number;
  totalKobo: number;
  actions: string[];
};

type Courier = {courier: string;shipments: number;delivered: number;deliveredRate: number;failedAttempts: number;averageHours: number | null;};
type Result = {tab: Tab;counts: Record<Tab, number>;items: Shipment[];couriers: Courier[];};

const TABS: {id: Tab;label: string;empty: string;}[] = [
{ id: 'dispatch', label: 'To dispatch', empty: 'Nothing waiting to be sent. Accepted delivery orders appear here.' },
{ id: 'transit', label: 'In transit', empty: 'Nothing on the road right now.' },
{ id: 'problems', label: 'Problems', empty: 'No failed, returned or lost deliveries. 🎉' },
{ id: 'pickup', label: 'Pickups', empty: 'No orders waiting for customers to collect.' },
{ id: 'delivered', label: 'Delivered', empty: 'Nothing delivered in the last 30 days yet.' }];


/** Couriers commonly used in Nigeria, suggested when dispatching (any name is accepted). */
const COMMON_COURIERS = ['GIG Logistics', 'Kwik Delivery', 'Sendbox', 'DHL', 'Own rider'];

const n = (kobo: number) => formatNaira(kobo / 100);
const days = (d: number) => d === 0 ? 'today' : d === 1 ? '1 day' : `${d} days`;
const avgTime = (h: number | null) => h === null ? '—' : h < 1 ? 'under 1 h' : h < 24 ? `${h} h` : `${Math.round(h / 24 * 10) / 10} days`;

/** Seller Centre → Shipments: accepted orders on their way to customers. */
export function MerchantShipments() {
  const [tab, setTab] = useState<Tab>('dispatch');
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setSearch(query.trim()), 300);
    return () => clearTimeout(t);
  }, [query]);
  const res = useApi<Result>(`/merchant/shipments?tab=${tab}${search ? `&q=${encodeURIComponent(search)}` : ''}`);
  const d = res.data;
  const known = [...new Set([...(d?.couriers.map((c) => c.courier) ?? []), ...COMMON_COURIERS])];

  return (
    <div className="flex min-h-screen w-full bg-canvas font-sans text-ink">
      <PortalSidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <PortalHeader crumbs={[{ label: 'Shipments', icon: TruckIcon }]} />
        <main className="mx-auto w-full max-w-6xl flex-1 p-4 sm:p-6">
          <h1 className="text-2xl font-semibold tracking-tight">Shipments</h1>
          <p className="mt-1 text-sm text-neutral-600">Accepted orders on their way to customers. The customer gets a WhatsApp update at each step.</p>

          <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
            <div role="tablist" aria-label="Shipment stage" className="flex flex-wrap gap-1 rounded-lg bg-white p-1 ring-1 ring-line">
              {TABS.map((t) =>
              <button
                key={t.id}
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => setTab(t.id)}
                className={`flex h-8 items-center gap-1.5 rounded-md px-3 text-sm font-medium ${tab === t.id ? 'bg-brand-soft text-brand-dark' : 'text-neutral-600 hover:text-ink'}`}>

                  {t.label}
                  <span className={`rounded-full px-1.5 text-xs tabular-nums ${t.id === 'problems' && d?.counts.problems ? 'bg-red-50 text-red-700' : 'bg-canvas text-neutral-600'}`}>
                    {d?.counts[t.id] ?? 0}
                  </span>
                </button>
              )}
            </div>
            <label className="relative w-full sm:w-72">
              <span className="sr-only">Search shipments</span>
              <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden="true" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Order, tracking, courier or name"
                className="h-10 w-full rounded-lg border border-line bg-white pl-9 pr-3 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20" />

            </label>
          </div>

          <datalist id="courier-names">
            {known.map((c) => <option key={c} value={c} />)}
          </datalist>

          <div className="mt-4">
            {res.error ?
            <LoadProblem error={res.error} onRetry={() => void res.reload()} /> :
            !d ?
            <p className="rounded-2xl border border-line bg-white px-6 py-16 text-center text-sm text-neutral-600" aria-busy="true">Loading shipments…</p> :
            d.items.length === 0 ?
            <div className="flex flex-col items-center rounded-2xl border border-dashed border-neutral-300 bg-white px-6 py-14 text-center">
                <PackageCheckIcon className="h-10 w-10 text-muted" aria-hidden="true" />
                <p className="mt-3 text-sm text-neutral-600">{search ? 'No shipments match your search.' : TABS.find((t) => t.id === tab)?.empty}</p>
              </div> :

            <ul className="flex flex-col gap-3">
                {d.items.map((s) => <ShipmentCard key={s.ref} s={s} onChanged={() => void res.reload()} />)}
              </ul>
            }
          </div>

          {d && d.couriers.length > 0 &&
          <section className="mt-8 rounded-2xl border border-line bg-white p-5">
              <h2 className="text-base font-semibold">Courier performance · last 90 days</h2>
              <p className="mt-1 text-sm text-neutral-600">From your own shipments: how reliable and how fast each courier has been.</p>
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="border-b border-line text-left text-xs font-medium text-neutral-500">
                    <tr>
                      <th scope="col" className="py-2 pr-3">Courier</th>
                      <th scope="col" className="px-3 py-2 text-right">Shipments</th>
                      <th scope="col" className="px-3 py-2 text-right">Delivered</th>
                      <th scope="col" className="px-3 py-2 text-right">Failed attempts</th>
                      <th scope="col" className="py-2 pl-3 text-right">Average time</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {d.couriers.map((c) =>
                  <tr key={c.courier}>
                        <td className="py-2.5 pr-3 font-medium">{c.courier}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{c.shipments}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{c.delivered} <span className="text-neutral-500">({c.deliveredRate}%)</span></td>
                        <td className={`px-3 py-2.5 text-right tabular-nums ${c.failedAttempts ? 'text-red-700' : ''}`}>{c.failedAttempts}</td>
                        <td className="py-2.5 pl-3 text-right tabular-nums">{avgTime(c.averageHours)}</td>
                      </tr>
                  )}
                  </tbody>
                </table>
              </div>
            </section>
          }
        </main>
      </div>
    </div>);

}

/** One shipment with its next step inline. Everything else is on the order page. */
function ShipmentCard({ s, onChanged }: {s: Shipment;onChanged: () => void;}) {
  const [open, setOpen] = useState<'dispatch' | 'failed' | null>(null);
  const [courier, setCourier] = useState('');
  const [tracking, setTracking] = useState('');
  const [contact, setContact] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const act = (action: string, body: object = {}) => {
    setBusy(true);
    setError('');
    api(`/merchant/orders/${encodeURIComponent(s.ref)}/${action}`, { body }).
    then(() => {setOpen(null);onChanged();}).
    catch((e: unknown) => setError(errorMessage(e))).
    finally(() => setBusy(false));
  };
  const has = (a: string) => s.actions.includes(a);
  const pickup = s.method === 'PICKUP';
  const problem = s.deliveryStatus === 'FAILED_ATTEMPT' || s.deliveryStatus === 'RETURNED_TO_SENDER' || s.deliveryStatus === 'LOST';
  const btn = 'inline-flex h-9 items-center rounded-lg px-3 text-sm font-medium disabled:opacity-50';
  const field = 'h-9 w-full rounded-lg border border-line bg-white px-3 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20';

  return (
    <li className={`rounded-2xl border bg-white p-4 ${problem ? 'border-red-200' : 'border-line'}`}>
      <div className="flex flex-wrap items-start gap-x-6 gap-y-2">
        <div className="min-w-[180px] flex-1">
          <Link to={`/merchant/orders/${s.ref}`} className="font-medium hover:underline">{s.ref}</Link>
          <p className="mt-0.5 flex items-center gap-1.5 text-sm text-neutral-600">
            {pickup ? <StoreIcon className="h-3.5 w-3.5" aria-hidden="true" /> : <TruckIcon className="h-3.5 w-3.5" aria-hidden="true" />}
            {s.customer.name} · {pickup ? 'pickup' : `${s.customer.area}, ${s.customer.state}`}
            {s.customer.phone && <> · {formatPhone(s.customer.phone)}</>}
          </p>
        </div>
        <div className="text-sm">
          {s.courier ?
          <p><span className="text-neutral-500">With</span> {s.courier}{s.trackingRef && <span className="text-neutral-500"> · {s.trackingRef}</span>}</p> :
          <p className="text-neutral-500">{s.units} {s.units === 1 ? 'item' : 'items'} · {n(s.totalKobo)}</p>
          }
          <p className="text-xs text-neutral-500">
            {s.deliveredAt ?
            `Delivered ${formatDateTime(s.deliveredAt)}` :
            s.dispatchedAt ?
            `Sent ${days(s.daysWaiting)} ago${s.etaText ? ` · usually ${s.etaText}` : ''}` :
            `Accepted ${days(s.daysWaiting)} ago`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {has('prepare') && <button type="button" disabled={busy} onClick={() => act('prepare')} className={`${btn} border border-line hover:bg-canvas`}>Start preparing</button>}
          {has('dispatch') && <button type="button" disabled={busy} onClick={() => setOpen(open === 'dispatch' ? null : 'dispatch')} className={`${btn} bg-brand-dark text-white hover:bg-brand`}>Dispatch</button>}
          {has('ready') && <button type="button" disabled={busy} onClick={() => act('ready')} className={`${btn} bg-brand-dark text-white hover:bg-brand`}>Ready for pickup</button>}
          {has('deliver') &&
          <button
            type="button"
            disabled={busy}
            onClick={() => {if (window.confirm(pickup ? 'Has the customer collected this order?' : 'Has the customer received this order?')) act('deliver');}}
            className={`${btn} bg-brand-dark text-white hover:bg-brand`}>

              {pickup ? 'Mark collected' : 'Mark delivered'}
            </button>
          }
          {has('failed_attempt') && <button type="button" disabled={busy} onClick={() => setOpen(open === 'failed' ? null : 'failed')} className={`${btn} border border-line text-red-700 hover:bg-red-50`}>Delivery failed</button>}
          {has('retry_delivery') && <button type="button" disabled={busy} onClick={() => act('retry-delivery')} className={`${btn} bg-brand-dark text-white hover:bg-brand`}>Try delivery again</button>}
        </div>
      </div>

      {problem &&
      <p className="mt-3 flex items-start gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
          <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          {s.deliveryStatus === 'FAILED_ATTEMPT' ?
        `${s.failedAttempts} failed ${s.failedAttempts === 1 ? 'attempt' : 'attempts'}${s.lastFailureNote ? `: “${s.lastFailureNote}”` : ''}. Arrange another try, or contact the customer.` :
        s.deliveryStatus === 'RETURNED_TO_SENDER' ? 'Returned to you. Contact WakaTrade support about a refund or re-delivery.' : 'Reported lost. Contact WakaTrade support.'}
        </p>
      }

      {open === 'dispatch' &&
      <form
        className="mt-4 grid gap-3 border-t border-line pt-4 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          act('dispatch', { courier: courier.trim(), ...(tracking.trim() ? { trackingRef: tracking.trim() } : {}), ...(contact.trim() ? { contact: contact.trim() } : {}) });
        }}>

          <label className="text-sm font-medium">Courier or rider
            <input list="courier-names" className={`${field} mt-1`} value={courier} onChange={(e) => setCourier(e.target.value)} minLength={2} maxLength={80} required />
          </label>
          <label className="text-sm font-medium">Tracking number <span className="font-normal text-neutral-500">(optional)</span>
            <input className={`${field} mt-1`} value={tracking} onChange={(e) => setTracking(e.target.value)} maxLength={80} />
          </label>
          <label className="text-sm font-medium">Rider’s phone <span className="font-normal text-neutral-500">(optional)</span>
            <input className={`${field} mt-1`} value={contact} onChange={(e) => setContact(e.target.value)} maxLength={80} />
          </label>
          <button type="submit" disabled={busy} className={`${btn} bg-brand-dark text-white hover:bg-brand`}>{busy ? 'Sending…' : 'Confirm dispatch'}</button>
        </form>
      }

      {open === 'failed' &&
      <form
        className="mt-4 flex flex-wrap items-end gap-3 border-t border-line pt-4"
        onSubmit={(e) => {
          e.preventDefault();
          act('failed-attempt', note.trim() ? { note: note.trim() } : {});
        }}>

          <label className="min-w-[240px] flex-1 text-sm font-medium">What happened? <span className="font-normal text-neutral-500">(for your records)</span>
            <input className={`${field} mt-1`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="e.g. Customer not reachable on phone" />
          </label>
          <button type="submit" disabled={busy} className={`${btn} bg-red-700 text-white hover:bg-red-800`}>{busy ? 'Saving…' : 'Record failed attempt'}</button>
        </form>
      }

      {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
    </li>);

}
