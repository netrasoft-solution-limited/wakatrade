import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangleIcon,
  ArrowDownRightIcon,
  ArrowUpRightIcon,
  ChevronRightIcon,
  ClockIcon,
  FactoryIcon,
  PackageIcon,
  PackageXIcon,
  TruckIcon } from
'lucide-react';
import { PortalHeader } from '../components/portal/PortalHeader';
import { PortalSidebar } from '../components/portal/PortalSidebar';
import { FulfilmentPill } from '../components/merchant/OrderBadges';
import { SalesChart, type SalesDay } from '../components/merchant/SalesChart';
import { LoadProblem } from '../components/storefront/LoadState';
import { SetupChecklist } from '../components/merchant/SetupChecklist';
import type { FulfilmentStatus } from '../data/merchantOrders';
import { useApi } from '../hooks/useApi';
import { formatRemaining, timeAgo, useNow } from '../hooks/useNow';
import { formatNaira } from '../lib/format';
import { whatsappShare } from '../hooks/useShopperState';
import { useAuth } from '../state/AuthStore';

type Period = 'today' | '7d' | '30d';

type Overview = {
  store: {slug: string;name: string;status: string;};
  period: Period;
  sales: {salesKobo: number;orders: number;units: number;averageOrderKobo: number;previous: {salesKobo: number;orders: number;units: number;averageOrderKobo: number;};};
  daily: SalesDay[];
  topProducts: {productId: string;name: string;units: number;salesKobo: number;}[];
  attention: {
    toAccept: number;
    nextAcceptBy: string | null;
    nextAcceptRef: string | null;
    toShip: number;
    readyForPickup: number;
    failedDelivery: number;
    lowStock: {productId: string;product: string;variant: string;stock: number;lowStockAt: number;}[];
  };
  listings: {published: number;inReview: number;drafts: number;rejected: number;};
  balances: {pendingKobo: number;readyKobo: number;paidOutKobo: number;};
  recentOrders: {ref: string;paidAt: string;customer: string;fulfilmentStatus: string;deliveryStatus: string;totalKobo: number;}[];
};

const PERIODS: {id: Period;label: string;compare: string;}[] = [
{ id: 'today', label: 'Today', compare: 'yesterday' },
{ id: '7d', label: '7 days', compare: 'previous 7 days' },
{ id: '30d', label: '30 days', compare: 'previous 30 days' }];


const n = (kobo: number) => formatNaira(kobo / 100);

/** Seller Centre home: what needs doing now, then how the store is selling. */
export function MerchantOverview() {
  const [period, setPeriod] = useState<Period>('7d');
  const store = useAuth().user?.merchants[0];
  const res = useApi<Overview>(`/merchant/overview?period=${period}`);
  const now = useNow(60_000);
  const o = res.data;
  const compare = PERIODS.find((p) => p.id === period)?.compare ?? '';

  return (
    <div className="flex min-h-screen w-full bg-canvas font-sans text-ink">
      <PortalSidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <PortalHeader crumbs={[{ label: 'Store overview', icon: FactoryIcon }]} />
        <main className="mx-auto w-full max-w-6xl flex-1 p-4 sm:p-6">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight">{o?.store.name ?? 'Store overview'}</h1>
              <p className="mt-1 text-sm text-neutral-600">What needs your attention, and how your store is selling.</p>
              {store?.status === 'APPROVED' &&
              <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                  <Link to={`/store/${store.slug}`} className="font-medium text-brand-dark hover:underline">View your store</Link>
                  <a href={whatsappShare(`Shop ${store.name} on WakaTrade:`, `${window.location.origin}/store/${store.slug}`)} target="_blank" rel="noopener noreferrer" className="font-medium text-[#128C4B] hover:underline">Share on WhatsApp</a>
                </p>
              }
            </div>
            <div role="tablist" aria-label="Period" className="flex gap-1 rounded-lg bg-white p-1 ring-1 ring-line">
              {PERIODS.map((p) =>
              <button
                key={p.id}
                role="tab"
                aria-selected={period === p.id}
                onClick={() => setPeriod(p.id)}
                className={`h-8 rounded-md px-3 text-sm font-medium ${period === p.id ? 'bg-brand-soft text-brand-dark' : 'text-neutral-600 hover:text-ink'}`}>

                  {p.label}
                </button>
              )}
            </div>
          </div>
          <SetupChecklist />

          {res.error ?
          <div className="mt-6"><LoadProblem error={res.error} onRetry={() => void res.reload()} /></div> :
          !o ?
          <p className="mt-6 rounded-2xl border border-line bg-white px-6 py-16 text-center text-sm text-neutral-600" aria-busy="true">Loading your store…</p> :

          <>
              <Attention o={o} now={now} />

              <section aria-label="Sales" className="mt-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
                <Stat label="Sales" value={n(o.sales.salesKobo)} now={o.sales.salesKobo} before={o.sales.previous.salesKobo} compare={compare} note="Items sold, before commission" />
                <Stat label="Orders" value={String(o.sales.orders)} now={o.sales.orders} before={o.sales.previous.orders} compare={compare} />
                <Stat label="Average order" value={n(o.sales.averageOrderKobo)} now={o.sales.averageOrderKobo} before={o.sales.previous.averageOrderKobo} compare={compare} />
                <Stat label="Items sold" value={String(o.sales.units)} now={o.sales.units} before={o.sales.previous.units} compare={compare} />
              </section>

              <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_340px]">
                <Card title={`Sales by day · last ${o.daily.length} days`}>
                  {o.daily.every((d) => d.salesKobo === 0) ?
                <p className="py-12 text-center text-sm text-neutral-600">No sales yet in this period. Paid orders show here as they come in.</p> :
                <SalesChart days={o.daily} />
                }
                </Card>

                <Card title="Top products" action={<Link to="/merchant/products" className="text-sm text-brand-dark hover:underline">All products</Link>}>
                  {o.topProducts.length === 0 ?
                <p className="py-6 text-sm text-neutral-600">Your best sellers appear here.</p> :

                <ol className="flex flex-col gap-3">
                      {o.topProducts.map((t) =>
                  <li key={t.productId}>
                          <div className="flex items-baseline justify-between gap-3 text-sm">
                            <Link to={`/merchant/products/${t.productId}/edit`} className="min-w-0 truncate font-medium hover:underline">{t.name}</Link>
                            <span className="shrink-0 tabular-nums">{n(t.salesKobo)}</span>
                          </div>
                          <div className="mt-1 flex items-center gap-2">
                            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-canvas">
                              <div className="h-full rounded-full bg-brand" style={{ width: `${Math.max(4, t.salesKobo / o.topProducts[0].salesKobo * 100)}%` }} />
                            </div>
                            <span className="shrink-0 text-xs tabular-nums text-neutral-500">{t.units} sold</span>
                          </div>
                        </li>
                  )}
                    </ol>
                }
                </Card>
              </div>

              <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_340px]">
                <Card title="Recent orders" action={<Link to="/merchant/orders?tab=all" className="text-sm text-brand-dark hover:underline">All orders</Link>}>
                  {o.recentOrders.length === 0 ?
                <p className="py-6 text-sm text-neutral-600">No paid orders yet. Share your products on WhatsApp to get your first sale.</p> :

                <ul className="-mx-5 divide-y divide-line">
                      {o.recentOrders.map((r) =>
                  <li key={r.ref}>
                          <Link to={`/merchant/orders/${r.ref}`} className="flex items-center gap-3 px-5 py-3 text-sm hover:bg-canvas">
                            <span className="min-w-0 flex-1">
                              <span className="block whitespace-nowrap font-medium">{r.ref}</span>
                              <span className="block text-xs text-neutral-500">{r.customer} · {timeAgo(r.paidAt, now)}</span>
                              {/* On phones the status sits under the order, so the row keeps its width. */}
                              <span className="mt-1 block sm:hidden"><FulfilmentPill status={r.fulfilmentStatus.toLowerCase() as FulfilmentStatus} /></span>
                            </span>
                            <span className="hidden sm:block"><FulfilmentPill status={r.fulfilmentStatus.toLowerCase() as FulfilmentStatus} /></span>
                            <span className="shrink-0 text-right tabular-nums sm:w-24">{n(r.totalKobo)}</span>
                            <ChevronRightIcon className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
                          </Link>
                        </li>
                  )}
                    </ul>
                }
                </Card>

                <div className="flex flex-col gap-6">
                  <Card title="Money" action={<Link to="/merchant/finance" className="text-sm text-brand-dark hover:underline">Finance</Link>}>
                    <dl className="flex flex-col gap-2 text-sm">
                      <Row label="Not yet payable" value={n(o.balances.pendingKobo)} />
                      <Row label="Scheduled for payout" value={n(o.balances.readyKobo)} />
                      <Row label="Paid out so far" value={n(o.balances.paidOutKobo)} />
                    </dl>
                  </Card>
                  <Card title="Listings" action={<Link to="/merchant/products" className="text-sm text-brand-dark hover:underline">Manage</Link>}>
                    <dl className="flex flex-col gap-2 text-sm">
                      <Row label="Live" value={String(o.listings.published)} />
                      <Row label="In review" value={String(o.listings.inReview)} />
                      <Row label="Drafts" value={String(o.listings.drafts)} />
                      <Row label="Rejected" value={String(o.listings.rejected)} />
                    </dl>
                  </Card>
                </div>
              </div>
            </>
          }
        </main>
      </div>
    </div>);

}

/** Things waiting on the merchant, most urgent first. Hidden when there's nothing to do. */
function Attention({ o, now }: {o: Overview;now: number;}) {
  const a = o.attention;
  const items: {key: string;icon: ReactNode;text: ReactNode;to: string;urgent?: boolean;}[] = [];
  if (a.toAccept)
  items.push({
    key: 'accept',
    urgent: true,
    icon: <ClockIcon className="h-4 w-4" aria-hidden="true" />,
    to: '/merchant/orders?tab=accept',
    text:
    <>
          <strong>Accept {a.toAccept} {a.toAccept === 1 ? 'order' : 'orders'}</strong>
          {a.nextAcceptBy && ` · next deadline in ${formatRemaining(new Date(a.nextAcceptBy).getTime() - now)}, or it’s cancelled and refunded`}
        </>

  });
  if (a.failedDelivery)
  items.push({
    key: 'failed',
    urgent: true,
    icon: <AlertTriangleIcon className="h-4 w-4" aria-hidden="true" />,
    to: '/merchant/orders?tab=transit',
    text: <><strong>{a.failedDelivery} failed {a.failedDelivery === 1 ? 'delivery' : 'deliveries'}</strong> · arrange another attempt</>
  });
  if (a.toShip)
  items.push({
    key: 'ship',
    icon: <TruckIcon className="h-4 w-4" aria-hidden="true" />,
    to: '/merchant/orders?tab=ship',
    text: <><strong>Ship {a.toShip} {a.toShip === 1 ? 'order' : 'orders'}</strong> · accepted and waiting for dispatch</>
  });
  if (a.readyForPickup)
  items.push({
    key: 'pickup',
    icon: <PackageIcon className="h-4 w-4" aria-hidden="true" />,
    to: '/merchant/orders?tab=transit',
    text: <><strong>{a.readyForPickup} pickup {a.readyForPickup === 1 ? 'order' : 'orders'}</strong> · to prepare or hand over</>
  });
  if (o.listings.rejected)
  items.push({
    key: 'rejected',
    icon: <PackageXIcon className="h-4 w-4" aria-hidden="true" />,
    to: '/merchant/products',
    text: <><strong>{o.listings.rejected} rejected {o.listings.rejected === 1 ? 'listing' : 'listings'}</strong> · see what to fix</>
  });

  return (
    <section aria-label="Needs your attention" className="mt-6 grid gap-6 lg:grid-cols-[1fr_340px]">
      <div className="rounded-2xl border border-line bg-white p-5">
        <h2 className="text-base font-semibold">Needs your attention</h2>
        {items.length === 0 ?
        <p className="mt-2 text-sm text-neutral-600">You’re all caught up. New orders appear here first.</p> :

        <ul className="-mx-5 mt-2 divide-y divide-line">
            {items.map((i) =>
          <li key={i.key}>
                <Link to={i.to} className="flex items-center gap-3 px-5 py-3 text-sm hover:bg-canvas">
                  <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${i.urgent ? 'bg-amber-50 text-amber-700' : 'bg-canvas text-neutral-600'}`}>{i.icon}</span>
                  <span className="min-w-0 flex-1">{i.text}</span>
                  <ChevronRightIcon className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
                </Link>
              </li>
          )}
          </ul>
        }
      </div>
      <div className="rounded-2xl border border-line bg-white p-5">
        <h2 className="text-base font-semibold">Low stock</h2>
        {a.lowStock.length === 0 ?
        <p className="mt-2 text-sm text-neutral-600">All live listings are above their low-stock level.</p> :

        <ul className="mt-2 flex flex-col gap-2 text-sm">
            {a.lowStock.map((l) =>
          <li key={`${l.productId}-${l.variant}`} className="flex items-baseline justify-between gap-3">
                <Link to={`/merchant/products/${l.productId}/edit`} className="min-w-0 truncate hover:underline">
                  {l.product}{l.variant && l.variant !== 'Default' ? ` (${l.variant})` : ''}
                </Link>
                <span className={`shrink-0 text-xs font-medium tabular-nums ${l.stock === 0 ? 'text-red-700' : 'text-amber-700'}`}>
                  {l.stock === 0 ? 'Sold out' : `${l.stock} left`}
                </span>
              </li>
          )}
          </ul>
        }
      </div>
    </section>);

}

function Stat({ label, value, now, before, compare, note }: {label: string;value: string;now: number;before: number;compare: string;note?: string;}) {
  const change = before === 0 ? null : Math.round((now - before) / before * 100);
  return (
    <div className="rounded-2xl border border-line bg-white p-4">
      <p className="text-sm text-neutral-600">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums tracking-tight">{value}</p>
      <p className="mt-1 flex items-center gap-1 text-xs text-neutral-500">
        {change === null ?
        before === 0 && now > 0 ? `New vs ${compare}` : `Same as ${compare}` :
        <>
            {change >= 0 ?
          <ArrowUpRightIcon className="h-3.5 w-3.5 text-brand-dark" aria-hidden="true" /> :
          <ArrowDownRightIcon className="h-3.5 w-3.5 text-red-700" aria-hidden="true" />}
            <span className="tabular-nums">{change >= 0 ? '+' : ''}{change}%</span> vs {compare}
          </>
        }
      </p>
      {note && <p className="mt-0.5 text-[11px] text-neutral-400">{note}</p>}
    </div>);

}

function Card({ title, action, children }: {title: string;action?: ReactNode;children: ReactNode;}) {
  return (
    <section className="rounded-2xl border border-line bg-white p-5">
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 className="text-base font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </section>);

}

function Row({ label, value }: {label: string;value: string;}) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-neutral-600">{label}</dt>
      <dd className="font-medium tabular-nums">{value}</dd>
    </div>);

}
