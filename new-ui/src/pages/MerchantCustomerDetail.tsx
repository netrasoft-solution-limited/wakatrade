import type { ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ChevronRightIcon, GlobeIcon, MessageCircleIcon, UsersIcon } from 'lucide-react';
import { FulfilmentPill } from '../components/merchant/OrderBadges';
import { PortalHeader } from '../components/portal/PortalHeader';
import { PortalSidebar } from '../components/portal/PortalSidebar';
import { LoadProblem } from '../components/storefront/LoadState';
import type { FulfilmentStatus } from '../data/merchantOrders';
import { useApi } from '../hooks/useApi';
import { formatDateTime } from '../hooks/useNow';
import { formatNaira, formatPhone } from '../lib/format';
import type { CustomerRow } from './MerchantCustomers';

type Detail = CustomerRow & {
  favouriteProducts: {name: string;units: number;}[];
  history: {
    ref: string;
    paidAt: string;
    channel: 'WEB' | 'WHATSAPP';
    fulfilmentStatus: string;
    items: {name: string;variant: string;qty: number;}[];
    totalKobo: number;
  }[];
};

const n = (kobo: number) => formatNaira(kobo / 100);
const longDate = (iso: string) => new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' });

/** One customer's history with this store. */
export function MerchantCustomerDetail() {
  const { id = '' } = useParams();
  const res = useApi<Detail>(`/merchant/customers/${id}`);
  const c = res.data;

  return (
    <div className="flex min-h-screen w-full bg-canvas font-sans text-ink">
      <PortalSidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <PortalHeader crumbs={[{ label: 'Customers', icon: UsersIcon, to: '/merchant/customers' }, { label: c?.name ?? 'Customer' }]} />
        <main className="mx-auto w-full max-w-5xl flex-1 p-4 sm:p-6">
          {res.error ?
          <LoadProblem error={res.error} onRetry={() => void res.reload()} /> :
          !c ?
          <p className="rounded-2xl border border-line bg-white px-6 py-16 text-center text-sm text-neutral-600" aria-busy="true">Loading…</p> :

          <>
              <h1 className="text-2xl font-semibold tracking-tight">{c.name}</h1>
              <p className="mt-1 text-sm text-neutral-600">
                {c.area}, {c.state} · customer since {longDate(c.firstOrderAt)}
              </p>

              <section aria-label="Summary" className="mt-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
                <Tile label="Orders" value={String(c.orders)} />
                <Tile label="Spent with you" value={n(c.spentKobo)} />
                <Tile label="Average order" value={n(c.averageOrderKobo)} />
                <Tile label="Last order" value={longDate(c.lastOrderAt)} />
              </section>

              <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_300px]">
                <Card title="Orders with your store">
                  <ul className="-mx-5 divide-y divide-line">
                    {c.history.map((o) =>
                  <li key={o.ref}>
                        <Link to={`/merchant/orders/${o.ref}`} className="flex items-center gap-3 px-5 py-3 text-sm hover:bg-canvas">
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-canvas text-neutral-600" title={o.channel === 'WHATSAPP' ? 'Ordered on WhatsApp' : 'Ordered on the website'}>
                            {o.channel === 'WHATSAPP' ? <MessageCircleIcon className="h-4 w-4" aria-label="WhatsApp" /> : <GlobeIcon className="h-4 w-4" aria-label="Website" />}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block font-medium">{o.ref}</span>
                            <span className="block truncate text-xs text-neutral-500">
                              {formatDateTime(o.paidAt)} · {o.items.map((i) => `${i.qty} × ${i.name}${i.variant && i.variant !== 'Default' ? ` (${i.variant})` : ''}`).join(', ')}
                            </span>
                          </span>
                          <FulfilmentPill status={o.fulfilmentStatus.toLowerCase() as FulfilmentStatus} />
                          <span className="w-24 shrink-0 text-right tabular-nums">{n(o.totalKobo)}</span>
                          <ChevronRightIcon className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
                        </Link>
                      </li>
                  )}
                  </ul>
                </Card>

                <div className="flex flex-col gap-6">
                  <Card title="Contact">
                    {c.phone ?
                  <p className="text-sm">{formatPhone(c.phone)}</p> :
                  <p className="text-sm text-neutral-600">Shown once you’ve accepted one of their orders.</p>
                  }
                    <p className="mt-2 text-xs text-neutral-500">
                      {c.ordersOnWhatsApp > 0 ? `${c.ordersOnWhatsApp} of their orders came through WhatsApp.` : 'They’ve ordered on the website.'}
                    </p>
                  </Card>
                  <Card title="What they buy">
                    {c.favouriteProducts.length === 0 ?
                  <p className="text-sm text-neutral-600">Nothing counted yet.</p> :

                  <ul className="flex flex-col gap-2 text-sm">
                        {c.favouriteProducts.map((p) =>
                    <li key={p.name} className="flex items-baseline justify-between gap-3">
                            <span className="min-w-0 truncate">{p.name}</span>
                            <span className="shrink-0 text-xs tabular-nums text-neutral-500">{p.units} bought</span>
                          </li>
                    )}
                      </ul>
                  }
                  </Card>
                </div>
              </div>
            </>
          }
        </main>
      </div>
    </div>);

}

function Tile({ label, value }: {label: string;value: string;}) {
  return (
    <div className="rounded-2xl border border-line bg-white p-4">
      <p className="text-sm text-neutral-600">{label}</p>
      <p className="mt-1 text-xl font-semibold tabular-nums tracking-tight">{value}</p>
    </div>);

}

function Card({ title, children }: {title: string;children: ReactNode;}) {
  return (
    <section className="rounded-2xl border border-line bg-white p-5">
      <h2 className="mb-3 text-base font-semibold">{title}</h2>
      {children}
    </section>);

}
