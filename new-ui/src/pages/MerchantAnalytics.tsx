import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDownRightIcon, ArrowUpRightIcon, BarChart3Icon, DownloadIcon } from 'lucide-react';
import { PortalHeader } from '../components/portal/PortalHeader';
import { PortalSidebar } from '../components/portal/PortalSidebar';
import { SalesChart, type Grain } from '../components/merchant/SalesChart';
import { LoadProblem } from '../components/storefront/LoadState';
import { useApi } from '../hooks/useApi';
import { formatNaira } from '../lib/format';

type Totals = {salesKobo: number;orders: number;units: number;customers: number;averageOrderKobo: number;commissionKobo: number;deliveryFeesKobo: number;earningsKobo: number;};
type Split = {key: string;orders: number;salesKobo: number;sharePct: number;};
type Report = {
  range: {from: string;to: string;days: number;grain: Grain;};
  summary: Totals;
  previous: Totals;
  series: {bucket: string;salesKobo: number;orders: number;}[];
  products: {productId: string;name: string;units: number;orders: number;salesKobo: number;sharePct: number;}[];
  states: {state: string;orders: number;salesKobo: number;sharePct: number;}[];
  channels: Split[];
  paymentMethods: Split[];
  customers: {new: number;returning: number;returningSalesKobo: number;returningSharePct: number;};
  fulfilment: {
    paidOrders: number;
    accepted: number;
    acceptanceRatePct: number | null;
    averageMinutesToAccept: number | null;
    rejected: number;
    rejectReasons: {reason: string;count: number;}[];
    missedDeadline: number;
    delivered: number;
    averageHoursToDeliver: number | null;
    failedAttempts: number;
  };
};

/** Lagos calendar date `daysAgo` days before today. */
const lagosDay = (daysAgo: number) => new Date(Date.now() + 3_600_000 - daysAgo * 86_400_000).toISOString().slice(0, 10);

const PRESETS = [
{ id: '7d', label: '7 days', days: 7 },
{ id: '30d', label: '30 days', days: 30 },
{ id: '90d', label: '90 days', days: 90 },
{ id: '12m', label: '12 months', days: 365 }];


/**
 * Categorical slots 1–3 of the dataviz reference palette (validated: adjacent CVD
 * ΔE ≥ 12.6; below 3:1 on white, so every segment also has a visible text label).
 */
const SERIES = ['#257de0', '#f47230', '#00b894'];
/** Colour follows the entity, never its rank, so it stays the same across ranges. */
const SLOT: Record<string, number> = { WEB: 0, WHATSAPP: 1, CARD: 0, TRANSFER: 1, USSD: 2 };
const colourOf = (key: string) => SERIES[SLOT[key] ?? 2];

const LABEL: Record<string, string> = {
  WEB: 'Website',
  WHATSAPP: 'WhatsApp',
  CARD: 'Card',
  TRANSFER: 'Bank transfer',
  USSD: 'USSD',
  out_of_stock: 'Out of stock',
  cannot_deliver: 'Can’t deliver there',
  pricing_error: 'Pricing error',
  other: 'Other reason'
};

const n = (kobo: number) => formatNaira(kobo / 100);
type SortKey = 'salesKobo' | 'units' | 'orders';

/** Seller Centre → Analytics. */
export function MerchantAnalytics() {
  const [preset, setPreset] = useState<string | null>('30d');
  const [from, setFrom] = useState(lagosDay(29));
  const [to, setTo] = useState(lagosDay(0));
  const [sort, setSort] = useState<SortKey>('salesKobo');
  const query = `from=${from}&to=${to}`;
  const res = useApi<Report>(`/merchant/analytics?${query}`);
  const r = res.data;

  const choose = (p: (typeof PRESETS)[number]) => {
    setPreset(p.id);
    setFrom(lagosDay(p.days - 1));
    setTo(lagosDay(0));
  };
  const products = r ? [...r.products].sort((a, b) => b[sort] - a[sort]) : [];

  return (
    <div className="flex min-h-screen w-full bg-canvas font-sans text-ink">
      <PortalSidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <PortalHeader crumbs={[{ label: 'Analytics', icon: BarChart3Icon }]} />
        <main className="mx-auto w-full max-w-6xl flex-1 p-4 sm:p-6">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight">Analytics</h1>
              <p className="mt-1 text-sm text-neutral-600">Paid orders only; rejected and cancelled ones aren’t counted as sales. Days are Lagos time.</p>
            </div>
            <a
              href={`/api/v1/merchant/analytics/export.csv?${query}`}
              download
              className="inline-flex h-10 items-center gap-2 rounded-lg border border-line bg-white px-3 text-sm font-medium hover:bg-canvas">

              <DownloadIcon className="h-4 w-4" aria-hidden="true" /> Export orders (CSV)
            </a>
          </div>

          <div className="mt-6 flex flex-wrap items-center gap-3">
            <div role="tablist" aria-label="Period" className="flex gap-1 rounded-lg bg-white p-1 ring-1 ring-line">
              {PRESETS.map((p) =>
              <button
                key={p.id}
                role="tab"
                aria-selected={preset === p.id}
                onClick={() => choose(p)}
                className={`h-8 rounded-md px-3 text-sm font-medium ${preset === p.id ? 'bg-brand-soft text-brand-dark' : 'text-neutral-600 hover:text-ink'}`}>

                  {p.label}
                </button>
              )}
            </div>
            <label className="flex items-center gap-2 text-sm text-neutral-600">
              From
              <input type="date" value={from} max={to} onChange={(e) => {setPreset(null);setFrom(e.target.value);}} className="h-10 rounded-lg border border-line bg-white px-2 text-sm text-ink" />
            </label>
            <label className="flex items-center gap-2 text-sm text-neutral-600">
              To
              <input type="date" value={to} min={from} max={lagosDay(0)} onChange={(e) => {setPreset(null);setTo(e.target.value);}} className="h-10 rounded-lg border border-line bg-white px-2 text-sm text-ink" />
            </label>
          </div>

          {res.error ?
          <div className="mt-6"><LoadProblem error={res.error} onRetry={() => void res.reload()} /></div> :
          !r ?
          <p className="mt-6 rounded-2xl border border-line bg-white px-6 py-16 text-center text-sm text-neutral-600" aria-busy="true">Working out your numbers…</p> :

          <>
              <section aria-label="Summary" className="mt-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
                <Stat label="Sales" value={n(r.summary.salesKobo)} now={r.summary.salesKobo} before={r.previous.salesKobo} />
                <Stat label="Orders" value={String(r.summary.orders)} now={r.summary.orders} before={r.previous.orders} />
                <Stat label="Average order" value={n(r.summary.averageOrderKobo)} now={r.summary.averageOrderKobo} before={r.previous.averageOrderKobo} />
                <Stat label="You earn" value={n(r.summary.earningsKobo)} now={r.summary.earningsKobo} before={r.previous.earningsKobo} />
              </section>

              <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_320px]">
                <Card title={`Sales by ${r.range.grain}`}>
                  {r.summary.salesKobo === 0 ?
                <p className="py-12 text-center text-sm text-neutral-600">No sales in this period.</p> :
                <SalesChart grain={r.range.grain} days={r.series.map((s) => ({ day: s.bucket, salesKobo: s.salesKobo, orders: s.orders }))} />
                }
                </Card>
                <Card title="Where the money goes">
                  <dl className="flex flex-col gap-2 text-sm">
                    <Row label="Items sold" value={n(r.summary.salesKobo)} />
                    <Row label="Delivery fees" value={`+ ${n(r.summary.deliveryFeesKobo)}`} />
                    <Row label="WakaTrade commission" value={`− ${n(r.summary.commissionKobo)}`} />
                    <div className="mt-1 border-t border-line pt-2"><Row label="You earn" value={n(r.summary.earningsKobo)} strong /></div>
                  </dl>
                  <p className="mt-3 text-xs text-neutral-500">Refunds after delivery and payouts are on the <Link to="/merchant/finance" className="underline">Finance</Link> page.</p>
                </Card>
              </div>

              <Card title="Products" className="mt-6">
                {products.length === 0 ?
              <p className="text-sm text-neutral-600">No products sold in this period.</p> :

              <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="border-b border-line text-left text-xs font-medium text-neutral-500">
                        <tr>
                          <th scope="col" className="py-2 pr-3">Product</th>
                          {([['units', 'Sold'], ['orders', 'Orders'], ['salesKobo', 'Sales']] as const).map(([k, label]) =>
                      <th key={k} scope="col" className="px-3 py-2 text-right" aria-sort={sort === k ? 'descending' : 'none'}>
                              <button type="button" onClick={() => setSort(k)} className={`hover:text-ink ${sort === k ? 'text-ink underline' : ''}`}>{label}</button>
                            </th>
                      )}
                          <th scope="col" className="w-40 py-2 pl-3">Share of sales</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {products.map((p) =>
                    <tr key={p.productId}>
                            <td className="py-2.5 pr-3"><Link to={`/merchant/products/${p.productId}/edit`} className="font-medium hover:underline">{p.name}</Link></td>
                            <td className="px-3 py-2.5 text-right tabular-nums">{p.units}</td>
                            <td className="px-3 py-2.5 text-right tabular-nums">{p.orders}</td>
                            <td className="px-3 py-2.5 text-right font-medium tabular-nums">{n(p.salesKobo)}</td>
                            <td className="py-2.5 pl-3">
                              <span className="flex items-center gap-2">
                                <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-canvas"><span className="block h-full rounded-full bg-brand" style={{ width: `${p.sharePct}%` }} /></span>
                                <span className="w-11 text-right text-xs tabular-nums text-neutral-500">{p.sharePct}%</span>
                              </span>
                            </td>
                          </tr>
                    )}
                      </tbody>
                    </table>
                  </div>
              }
              </Card>

              <div className="mt-6 grid gap-6 lg:grid-cols-3">
                <Card title="Where customers are">
                  {r.states.length === 0 ?
                <p className="text-sm text-neutral-600">No sales yet.</p> :

                <ul className="flex flex-col gap-2.5 text-sm">
                      {r.states.slice(0, 8).map((s) =>
                  <li key={s.state}>
                          <div className="flex items-baseline justify-between gap-2"><span>{s.state}</span><span className="tabular-nums">{n(s.salesKobo)}</span></div>
                          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-canvas"><div className="h-full rounded-full bg-brand" style={{ width: `${s.sharePct}%` }} /></div>
                        </li>
                  )}
                    </ul>
                }
                </Card>
                <Card title="How they order">
                  <SplitBar items={r.channels} />
                  <h3 className="mt-5 text-sm font-semibold">How they pay</h3>
                  <div className="mt-2"><SplitBar items={r.paymentMethods} /></div>
                </Card>
                <Card title="Customers">
                  <dl className="flex flex-col gap-2 text-sm">
                    <Row label="Bought from you" value={String(r.summary.customers)} />
                    <Row label="New customers" value={String(r.customers.new)} />
                    <Row label="Returning customers" value={String(r.customers.returning)} />
                    <Row label="Sales from returning" value={`${r.customers.returningSharePct}%`} />
                  </dl>
                  <p className="mt-3 text-xs text-neutral-500">Returning means they had bought from you before this period. <Link to="/merchant/customers" className="underline">See customers</Link></p>
                </Card>
              </div>

              <Card title="Fulfilment" className="mt-6">
                <div className="grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
                  <dl className="flex flex-col gap-2">
                    <Row label="Paid orders received" value={String(r.fulfilment.paidOrders)} />
                    <Row label="Acceptance rate" value={r.fulfilment.acceptanceRatePct === null ? '—' : `${r.fulfilment.acceptanceRatePct}%`} strong />
                    <Row label="Average time to accept" value={duration(r.fulfilment.averageMinutesToAccept)} />
                    <Row label="Missed the acceptance deadline" value={String(r.fulfilment.missedDeadline)} warn={r.fulfilment.missedDeadline > 0} />
                    <Row label="Rejected" value={String(r.fulfilment.rejected)} warn={r.fulfilment.rejected > 0} />
                  </dl>
                  <dl className="flex flex-col gap-2">
                    <Row label="Delivered" value={String(r.fulfilment.delivered)} />
                    <Row label="Average time from dispatch to delivery" value={r.fulfilment.averageHoursToDeliver === null ? '—' : r.fulfilment.averageHoursToDeliver < 1 ? 'under 1 h' : r.fulfilment.averageHoursToDeliver < 24 ? `${r.fulfilment.averageHoursToDeliver} h` : `${Math.round(r.fulfilment.averageHoursToDeliver / 24 * 10) / 10} days`} />
                    <Row label="Failed delivery attempts" value={String(r.fulfilment.failedAttempts)} warn={r.fulfilment.failedAttempts > 0} />
                    {r.fulfilment.rejectReasons.map((x) => <Row key={x.reason} label={`Rejected: ${LABEL[x.reason] ?? x.reason}`} value={String(x.count)} />)}
                  </dl>
                </div>
                <p className="mt-3 text-xs text-neutral-500">Missed deadlines and rejections mean refunds for customers and count against your store’s performance.</p>
              </Card>
            </>
          }
        </main>
      </div>
    </div>);

}

const duration = (min: number | null) => min === null ? '—' : min < 1 ? 'under 1 min' : min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;

/** A 100% bar split by category, each segment named with its value (visible labels). */
function SplitBar({ items }: {items: Split[];}) {
  if (items.length === 0) return <p className="text-sm text-neutral-600">No orders yet.</p>;
  // Fixed order (by slot) so segments don't swap places between ranges.
  const sorted = [...items].sort((a, b) => (SLOT[a.key] ?? 9) - (SLOT[b.key] ?? 9));
  return (
    <div>
      <div className="flex h-3 gap-0.5 overflow-hidden rounded-full" role="img" aria-label={sorted.map((s) => `${LABEL[s.key] ?? s.key} ${s.sharePct}%`).join(', ')}>
        {sorted.map((s) => <div key={s.key} style={{ width: `${s.sharePct}%`, background: colourOf(s.key) }} />)}
      </div>
      <ul className="mt-3 flex flex-col gap-1.5 text-sm">
        {sorted.map((s) =>
        <li key={s.key} className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: colourOf(s.key) }} aria-hidden="true" />
            <span className="flex-1">{LABEL[s.key] ?? s.key}</span>
            <span className="tabular-nums text-neutral-600">{s.orders} {s.orders === 1 ? 'order' : 'orders'}</span>
            <span className="w-12 text-right font-medium tabular-nums">{s.sharePct}%</span>
          </li>
        )}
      </ul>
    </div>);

}

function Stat({ label, value, now, before }: {label: string;value: string;now: number;before: number;}) {
  const change = before === 0 ? null : Math.round((now - before) / before * 100);
  return (
    <div className="rounded-2xl border border-line bg-white p-4">
      <p className="text-sm text-neutral-600">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums tracking-tight">{value}</p>
      <p className="mt-1 flex items-center gap-1 text-xs text-neutral-500">
        {change === null ?
        now > 0 ? 'Nothing in the period before' : 'No change' :
        <>
            {change >= 0 ?
          <ArrowUpRightIcon className="h-3.5 w-3.5 text-brand-dark" aria-hidden="true" /> :
          <ArrowDownRightIcon className="h-3.5 w-3.5 text-red-700" aria-hidden="true" />}
            <span className="tabular-nums">{change >= 0 ? '+' : ''}{change}%</span> vs the period before
          </>
        }
      </p>
    </div>);

}

function Card({ title, className = '', children }: {title: string;className?: string;children: ReactNode;}) {
  return (
    <section className={`rounded-2xl border border-line bg-white p-5 ${className}`}>
      <h2 className="mb-3 text-base font-semibold">{title}</h2>
      {children}
    </section>);

}

function Row({ label, value, strong, warn }: {label: string;value: string;strong?: boolean;warn?: boolean;}) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-neutral-600">{label}</dt>
      <dd className={`tabular-nums ${strong ? 'font-semibold' : 'font-medium'} ${warn ? 'text-red-700' : ''}`}>{value}</dd>
    </div>);

}
