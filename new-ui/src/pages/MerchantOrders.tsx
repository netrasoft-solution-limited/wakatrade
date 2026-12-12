import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ChevronRightIcon, GlobeIcon, InboxIcon, MessageCircleIcon, ShoppingBagIcon } from 'lucide-react';
import { PortalSidebar } from '../components/portal/PortalSidebar';
import { PortalHeader } from '../components/portal/PortalHeader';
import { AcceptCountdown, DeliveryPill, FulfilmentPill, PaymentPill } from '../components/merchant/OrderBadges';
import { orderTotal, orderUnits, type FulfilmentStatus, type MerchantOrder } from '../data/merchantOrders';
import { formatNaira } from '../lib/format';
import { timeAgo, useNow } from '../hooks/useNow';
import { useApi } from '../hooks/useApi';
import { summaryToMerchantOrder, type ApiOrderList } from '../state/MerchantOrdersStore';

type TabId = 'accept' | 'ship' | 'transit' | 'done' | 'cancelled' | 'all';

const tabs: {id: TabId;label: string;statuses?: FulfilmentStatus[];}[] = [
{ id: 'accept', label: 'To accept', statuses: ['pending_acceptance'] },
{ id: 'ship', label: 'To ship', statuses: ['accepted', 'preparing'] },
{ id: 'transit', label: 'Out / ready', statuses: ['dispatched', 'ready_for_pickup'] },
{ id: 'done', label: 'Completed', statuses: ['delivered', 'completed'] },
{ id: 'cancelled', label: 'Cancelled', statuses: ['rejected', 'cancelled'] },
{ id: 'all', label: 'All' }];


const ALL: FulfilmentStatus[] = [
'pending_acceptance', 'accepted', 'preparing', 'ready_for_pickup', 'dispatched', 'delivered', 'completed',
'rejected', 'cancelled', 'return_requested', 'returned', 'disputed'];

export const orderPath = (o: MerchantOrder) => `/merchant/orders/${o.id}`;

const PAGE_SIZE = 50;

export function MerchantOrders() {
  const now = useNow();
  // ?tab=ship etc. opens a tab directly (links from the store overview).
  // Tab and page live in the address, so Back returns to the same view.
  const [urlParams, setUrlParams] = useSearchParams();
  const tab: TabId = tabs.find((t) => t.id === urlParams.get('tab'))?.id ?? 'accept';
  const page = Math.max(1, Number(urlParams.get('page')) || 1);
  const setView = (next: {tab?: TabId;page?: number;}) =>
  setUrlParams((p) => {
    const q = new URLSearchParams(p);
    if (next.tab) {q.set('tab', next.tab);q.delete('page');}
    if (next.page) next.page > 1 ? q.set('page', String(next.page)) : q.delete('page');
    return q;
  });
  const setTab = (t: TabId) => setView({ tab: t });
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setSearch(query.trim()), 300);
    return () => clearTimeout(t);
  }, [query]);

  // The server filters, searches and orders (most urgent first while accepting).
  // A new search starts from the first page.
  const lastSearch = useRef(search);
  useEffect(() => {
    if (lastSearch.current === search) return;
    lastSearch.current = search;
    if (page > 1) setView({ page: 1 });
  }, [search]); // eslint-disable-line react-hooks/exhaustive-deps

  const statuses = tabs.find((t) => t.id === tab)?.statuses ?? ALL;
  const params = new URLSearchParams({ status: statuses.map((x) => x.toUpperCase()).join(','), pageSize: String(PAGE_SIZE), page: String(page) });
  if (search) params.set('q', search);
  const res = useApi<ApiOrderList>(`/merchant/orders?${params.toString()}`);
  // New paid orders arrive at any time; keep the list fresh.
  useEffect(() => {
    const t = setInterval(() => void res.reload(), 30_000);
    return () => clearInterval(t);
  }, [res.reload]); // eslint-disable-line react-hooks/exhaustive-deps

  // Orders move between tabs (accepted, shipped…): if this page emptied, go to the last one with orders.
  const total = res.data?.total ?? 0;
  const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
  useEffect(() => {
    if (res.data && page > lastPage) setView({ page: lastPage });
  }, [res.data, page, lastPage]); // eslint-disable-line react-hooks/exhaustive-deps

  const statusCounts = res.data?.statusCounts ?? {};
  const counts = Object.fromEntries(
    tabs.map((t) => [t.id, (t.statuses ?? ALL).reduce((sum, st) => sum + (statusCounts[st.toUpperCase()] ?? 0), 0)])
  ) as Record<TabId, number>;
  const results: MerchantOrder[] = (res.data?.items ?? []).map(summaryToMerchantOrder);

  return (
    <div className="flex min-h-screen w-full bg-canvas font-sans text-ink">
      <PortalSidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <PortalHeader
          query={query}
          onQueryChange={setQuery}
          searchPlaceholder="Search by order number or customer..."
          crumbs={[{ label: 'Orders', icon: ShoppingBagIcon }]} />


        <main className="flex-1 p-4 sm:p-6">
          <h1 className="text-2xl font-semibold tracking-tight">Orders</h1>
          <p className="mt-1 text-sm text-neutral-600">
            Accept new orders before the deadline, or they are cancelled and the customer is refunded automatically.
          </p>

          <nav aria-label="Filter orders" className="no-scrollbar -mx-4 mt-5 overflow-x-auto px-4 sm:mx-0 sm:px-0">
            <ul className="flex w-max gap-1 rounded-xl border border-line bg-white p-1">
              {tabs.map((t) => {
                const active = tab === t.id;
                const alert = t.id === 'accept' && counts.accept > 0;
                return (
                  <li key={t.id}>
                    <button
                      type="button"
                      onClick={() => setTab(t.id)}
                      aria-pressed={active}
                      className={`flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-xs font-medium transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
                      active ? 'bg-brand-soft text-brand-dark' : 'text-neutral-600 hover:bg-canvas hover:text-ink'}`
                      }>

                      {t.label}
                      <span
                        className={`rounded-full px-1.5 text-[11px] tabular-nums ${
                        alert ? 'bg-amber-500 text-white' : active ? 'bg-white text-brand-dark' : 'bg-canvas text-neutral-600'}`
                        }>

                        {counts[t.id]}
                      </span>
                    </button>
                  </li>);

              })}
            </ul>
          </nav>

          <p className="mt-4 text-sm text-neutral-600" aria-live="polite">
            {res.error ? res.error.message : !res.data ? 'Loading orders…' : res.data.total === 0 ? '' : `Showing ${(page - 1) * PAGE_SIZE + 1}–${(page - 1) * PAGE_SIZE + results.length} of ${res.data.total} ${res.data.total === 1 ? 'order' : 'orders'}`}
          </p>

          <div className="mt-3">
            {!res.data ? null : results.length === 0 ?
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-neutral-300 bg-white px-6 py-16 text-center">
                <InboxIcon className="h-10 w-10 text-muted" aria-hidden="true" />
                <h2 className="mt-4 text-base font-semibold">{query ? 'No matching orders' : 'Nothing here right now'}</h2>
                <p className="mt-1 max-w-sm text-sm text-neutral-600">
                  {query ? 'Check the order number or customer name.' : 'New orders appear here as soon as payment is confirmed.'}
                </p>
              </div> :

            <>
                <OrdersTable orders={results} now={now} />
                <OrdersCards orders={results} now={now} />
                {res.data.total > PAGE_SIZE &&
              <nav aria-label="Pages" className="mt-4 flex items-center justify-between gap-3">
                    <button type="button" disabled={page <= 1} onClick={() => setView({ page: page - 1 })} className="h-9 rounded-lg border border-line bg-white px-3 text-sm font-medium hover:bg-canvas disabled:opacity-40">← Previous</button>
                    <span className="text-sm text-neutral-600">Page {page} of {Math.ceil(res.data.total / PAGE_SIZE)}</span>
                    <button type="button" disabled={page * PAGE_SIZE >= res.data.total} onClick={() => setView({ page: page + 1 })} className="h-9 rounded-lg border border-line bg-white px-3 text-sm font-medium hover:bg-canvas disabled:opacity-40">Next →</button>
                  </nav>
              }
              </>
            }
          </div>
        </main>
      </div>
    </div>);

}

function ChannelIcon({ channel }: {channel: MerchantOrder['channel'];}) {
  return channel === 'whatsapp' ?
  <MessageCircleIcon className="h-3.5 w-3.5 text-[#128C4B]" aria-label="Ordered on WhatsApp" /> :
  <GlobeIcon className="h-3.5 w-3.5 text-neutral-500" aria-label="Ordered on the website" />;
}

function itemsSummary(o: MerchantOrder) {
  const first = o.items[0];
  const name = first.variantName ? `${first.name} (${first.variantName})` : first.name;
  return o.items.length > 1 ? `${name} + ${o.items.length - 1} more` : name;
}

function NextStep({ order: o, now }: {order: MerchantOrder;now: number;}) {
  if (o.fulfilment === 'pending_acceptance') return <AcceptCountdown acceptBy={o.acceptBy} now={now} compact />;
  if (o.fulfilment === 'accepted' || o.fulfilment === 'preparing')
  return <span className="text-sm text-neutral-700">{o.method === 'pickup' ? 'Get ready for pickup' : 'Dispatch'}</span>;
  if (o.delivery === 'failed_attempt') return <span className="text-sm font-medium text-red-700">Retry delivery</span>;
  return <span className="text-sm text-neutral-500">—</span>;
}

function OrdersTable({ orders, now }: {orders: MerchantOrder[];now: number;}) {
  return (
    <div className="hidden overflow-x-auto rounded-2xl border border-line bg-white md:block">
      <table className="w-full text-left text-sm">
        <thead className="border-b border-line bg-canvas text-xs text-neutral-600">
          <tr>
            <th scope="col" className="px-4 py-3 font-medium">Order</th>
            <th scope="col" className="hidden px-4 py-3 font-medium lg:table-cell">Customer</th>
            <th scope="col" className="px-4 py-3 font-medium">Items</th>
            <th scope="col" className="px-4 py-3 text-right font-medium">Total</th>
            <th scope="col" className="px-4 py-3 font-medium">Status</th>
            <th scope="col" className="px-4 py-3 font-medium">Next step</th>
            <th scope="col" className="px-2 py-3"><span className="sr-only">Open</span></th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {orders.map((o) =>
          <tr key={o.id} className="group relative align-top hover:bg-canvas/60">
              <td className="whitespace-nowrap px-4 py-3">
                <Link to={orderPath(o)} className="font-medium text-ink after:absolute after:inset-0 group-hover:text-brand-dark">
                  {o.ref}
                </Link>
                <p className="mt-0.5 flex items-center gap-1.5 text-xs text-neutral-600">
                  <ChannelIcon channel={o.channel} />
                  {timeAgo(o.placedAt, now)}
                </p>
              </td>
              <td className="hidden px-4 py-3 lg:table-cell">
                <p className="whitespace-nowrap">{o.customer.name}</p>
                <p className="mt-0.5 text-xs text-neutral-600">{o.customer.city}</p>
              </td>
              <td className="max-w-[240px] px-4 py-3">
                <p className="line-clamp-2">{itemsSummary(o)}</p>
                <p className="mt-0.5 text-xs text-neutral-600">
                  {orderUnits(o)} {orderUnits(o) === 1 ? 'unit' : 'units'} · {o.method === 'pickup' ? 'Pickup' : 'Delivery'}
                </p>
              </td>
              <td className="whitespace-nowrap px-4 py-3 text-right font-medium">{formatNaira(orderTotal(o))}</td>
              <td className="px-4 py-3">
                <div className="flex flex-col items-start gap-1">
                  <FulfilmentPill status={o.fulfilment} />
                  <StatusLine label="Payment"><PaymentPill status={o.payment} /></StatusLine>
                  <StatusLine label="Delivery"><DeliveryPill status={o.delivery} method={o.method} /></StatusLine>
                </div>
              </td>
              <td className="px-4 py-3"><NextStep order={o} now={now} /></td>
              <td className="px-2 py-3 text-neutral-400"><ChevronRightIcon className="h-4 w-4" aria-hidden="true" /></td>
            </tr>
          )}
        </tbody>
      </table>
    </div>);

}

function StatusLine({ label, children }: {label: string;children: React.ReactNode;}) {
  return (
    <span className="flex items-center gap-1.5 text-[11px] text-neutral-600">
      <span className="w-[52px]">{label}</span>
      {children}
    </span>);

}

function OrdersCards({ orders, now }: {orders: MerchantOrder[];now: number;}) {
  return (
    <ul className="flex flex-col gap-3 md:hidden">
      {orders.map((o) =>
      <li key={o.id}>
          <Link to={orderPath(o)} className="block rounded-2xl border border-line bg-white p-4 active:bg-canvas">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-medium">{o.ref}</p>
                <p className="mt-0.5 flex items-center gap-1.5 text-xs text-neutral-600">
                  <ChannelIcon channel={o.channel} />
                  {o.customer.name} · {o.customer.city} · {timeAgo(o.placedAt, now)}
                </p>
              </div>
              <p className="whitespace-nowrap font-semibold">{formatNaira(orderTotal(o))}</p>
            </div>
            <p className="mt-2 line-clamp-1 text-sm text-neutral-700">{itemsSummary(o)}</p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <FulfilmentPill status={o.fulfilment} />
              <PaymentPill status={o.payment} />
              <DeliveryPill status={o.delivery} method={o.method} />
            </div>
            {o.fulfilment === 'pending_acceptance' &&
          <div className="mt-3 border-t border-line pt-3">
                <AcceptCountdown acceptBy={o.acceptBy} now={now} />
              </div>
          }
          </Link>
        </li>
      )}
    </ul>);

}
