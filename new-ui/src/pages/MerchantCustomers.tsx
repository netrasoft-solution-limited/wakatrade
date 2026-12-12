import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRightIcon, MessageCircleIcon, SearchIcon, UsersIcon } from 'lucide-react';
import { PortalHeader } from '../components/portal/PortalHeader';
import { PortalSidebar } from '../components/portal/PortalSidebar';
import { LoadProblem } from '../components/storefront/LoadState';
import { useApi } from '../hooks/useApi';
import { timeAgo, useNow } from '../hooks/useNow';
import { formatNaira, formatPhone } from '../lib/format';

export type CustomerRow = {
  id: string;
  name: string;
  state: string;
  area: string;
  phone: string | null;
  orders: number;
  spentKobo: number;
  averageOrderKobo: number;
  firstOrderAt: string;
  lastOrderAt: string;
  ordersOnWhatsApp: number;
};

type List = {
  summary: {customers: number;repeatCustomers: number;repeatRate: number;newLast30Days: number;};
  total: number;
  pageSize: number;
  items: CustomerRow[];
};

type Sort = 'recent' | 'spend' | 'orders';
const SORTS: {id: Sort;label: string;}[] = [
{ id: 'recent', label: 'Most recent' },
{ id: 'spend', label: 'Top spenders' },
{ id: 'orders', label: 'Most orders' }];


const n = (kobo: number) => formatNaira(kobo / 100);

/** Seller Centre → Customers: everyone who has paid this store. */
export function MerchantCustomers() {
  const [sort, setSort] = useState<Sort>('recent');
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  useEffect(() => {
    const t = setTimeout(() => {setSearch(query.trim());setPage(1);}, 300);
    return () => clearTimeout(t);
  }, [query]);
  const params = new URLSearchParams({ sort, page: String(page), ...(search ? { q: search } : {}) });
  const res = useApi<List>(`/merchant/customers?${params.toString()}`);
  const now = useNow(60_000);
  const l = res.data;
  const pages = l ? Math.max(1, Math.ceil(l.total / l.pageSize)) : 1;

  return (
    <div className="flex min-h-screen w-full bg-canvas font-sans text-ink">
      <PortalSidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <PortalHeader crumbs={[{ label: 'Customers', icon: UsersIcon }]} />
        <main className="mx-auto w-full max-w-6xl flex-1 p-4 sm:p-6">
          <h1 className="text-2xl font-semibold tracking-tight">Customers</h1>
          <p className="mt-1 text-sm text-neutral-600">
            Everyone who has paid for an order from your store. Phone numbers show once you’ve accepted one of their orders.
          </p>

          {l &&
          <section aria-label="Summary" className="mt-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
              <Tile label="Customers" value={String(l.summary.customers)} />
              <Tile label="Came back again" value={String(l.summary.repeatCustomers)} note="Two or more orders" />
              <Tile label="Repeat rate" value={`${l.summary.repeatRate}%`} />
              <Tile label="New in last 30 days" value={String(l.summary.newLast30Days)} />
            </section>
          }

          <div className="mt-6 flex flex-wrap items-center gap-3">
            <label className="relative min-w-[220px] flex-1">
              <span className="sr-only">Search customers by name</span>
              <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden="true" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search by name"
                className="h-10 w-full rounded-lg border border-line bg-white pl-9 pr-3 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20" />

            </label>
            <label className="flex items-center gap-2 text-sm text-neutral-600">
              Sort by
              <select
                value={sort}
                onChange={(e) => {setSort(e.target.value as Sort);setPage(1);}}
                className="h-10 rounded-lg border border-line bg-white px-3 text-sm text-ink focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20">

                {SORTS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
              </select>
            </label>
          </div>

          <div className="mt-4">
            {res.error ?
            <LoadProblem error={res.error} onRetry={() => void res.reload()} /> :
            !l ?
            <p className="rounded-2xl border border-line bg-white px-6 py-16 text-center text-sm text-neutral-600" aria-busy="true">Loading customers…</p> :
            l.items.length === 0 ?
            <div className="flex flex-col items-center rounded-2xl border border-dashed border-neutral-300 bg-white px-6 py-16 text-center">
                <UsersIcon className="h-10 w-10 text-muted" aria-hidden="true" />
                <h2 className="mt-4 text-base font-semibold">{search ? 'No customers match that name' : 'No customers yet'}</h2>
                <p className="mt-1 text-sm text-neutral-600">{search ? 'Try another spelling.' : 'Customers appear here after their first paid order.'}</p>
              </div> :

            <div className="overflow-hidden rounded-2xl border border-line bg-white">
                <table className="w-full text-sm">
                  <thead className="border-b border-line bg-canvas text-left text-xs font-medium text-neutral-500">
                    <tr>
                      <th scope="col" className="px-5 py-3">Customer</th>
                      <th scope="col" className="hidden px-3 py-3 md:table-cell">Location</th>
                      <th scope="col" className="px-3 py-3 text-right">Orders</th>
                      <th scope="col" className="px-3 py-3 text-right">Spent</th>
                      <th scope="col" className="hidden px-3 py-3 sm:table-cell">Last order</th>
                      <th scope="col" className="w-8" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {l.items.map((c) =>
                  <tr key={c.id} className="relative hover:bg-canvas">
                        <td className="px-5 py-3">
                          <Link to={`/merchant/customers/${c.id}`} className="font-medium after:absolute after:inset-0">{c.name}</Link>
                          <span className="mt-0.5 flex items-center gap-1.5 text-xs text-neutral-500">
                            {c.phone ? formatPhone(c.phone) : 'Phone hidden until you accept an order'}
                            {c.ordersOnWhatsApp > 0 &&
                        <span className="inline-flex items-center gap-1 text-[#128C4B]" title="Has ordered on WhatsApp">
                                <MessageCircleIcon className="h-3 w-3" aria-hidden="true" /> WhatsApp
                              </span>
                        }
                          </span>
                        </td>
                        <td className="hidden px-3 py-3 text-neutral-600 md:table-cell">{c.area}, {c.state}</td>
                        <td className="px-3 py-3 text-right tabular-nums">
                          {c.orders}
                          {c.orders > 1 && <span className="ml-1.5 rounded-full bg-brand-soft px-1.5 py-0.5 text-[10px] font-medium text-brand-dark">Repeat</span>}
                        </td>
                        <td className="px-3 py-3 text-right font-medium tabular-nums">{n(c.spentKobo)}</td>
                        <td className="hidden px-3 py-3 text-neutral-600 sm:table-cell">{timeAgo(c.lastOrderAt, now)}</td>
                        <td className="pr-4"><ChevronRightIcon className="h-4 w-4 text-muted" aria-hidden="true" /></td>
                      </tr>
                  )}
                  </tbody>
                </table>
              </div>
            }
          </div>

          {l && pages > 1 &&
          <div className="mt-4 flex items-center justify-between text-sm text-neutral-600">
              <span>Page {page} of {pages} · {l.total} customers</span>
              <div className="flex gap-2">
                <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="h-9 rounded-lg border border-line bg-white px-3 disabled:opacity-50">Previous</button>
                <button type="button" disabled={page >= pages} onClick={() => setPage((p) => p + 1)} className="h-9 rounded-lg border border-line bg-white px-3 disabled:opacity-50">Next</button>
              </div>
            </div>
          }
        </main>
      </div>
    </div>);

}

function Tile({ label, value, note }: {label: string;value: string;note?: string;}) {
  return (
    <div className="rounded-2xl border border-line bg-white p-4">
      <p className="text-sm text-neutral-600">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums tracking-tight">{value}</p>
      {note && <p className="mt-1 text-xs text-neutral-500">{note}</p>}
    </div>);

}
