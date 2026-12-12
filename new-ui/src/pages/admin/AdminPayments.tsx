import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangleIcon, CreditCardIcon } from 'lucide-react';
import { AdminShell } from '../../components/admin/AdminShell';
import { Pill, type Tone } from '../../components/merchant/OrderBadges';
import { useApi } from '../../hooks/useApi';
import { money, when, words } from './AdminOrders';

type Filter = 'ALL' | 'SUCCEEDED' | 'INITIATED' | 'FAILED' | 'REVERSED' | 'PROBLEMS';
type Payments = {
  total: number;
  page: number;
  pageSize: number;
  counts: Record<string, number>;
  failedWebhooks: {provider: string;eventId: string;receivedAt: string;error: string | null;}[];
  items: {reference: string;provider: string;amountKobo: number;status: string;createdAt: string;confirmedAt: string | null;orderRef: string;customer: string;orderPaymentStatus: string;}[];
};

const TONE: Record<string, Tone> = { SUCCEEDED: 'green', INITIATED: 'amber', FAILED: 'neutral', REVERSED: 'red' };
const FILTERS: {id: Filter;label: string;count?: string;}[] = [
{ id: 'ALL', label: 'All' },
{ id: 'SUCCEEDED', label: 'Paid', count: 'SUCCEEDED' },
{ id: 'INITIATED', label: 'Started, not paid', count: 'INITIATED' },
{ id: 'FAILED', label: 'Failed', count: 'FAILED' },
{ id: 'REVERSED', label: 'Reversed', count: 'REVERSED' },
{ id: 'PROBLEMS', label: 'Late payments to check', count: 'LATE_PAYMENT_REVIEW' }];


/** Admin → Payments: every Paystack payment attempt, and the ones that need a look. */
export function AdminPayments() {
  const [filter, setFilter] = useState<Filter>('ALL');
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const params = new URLSearchParams({ page: String(page) });
  if (filter !== 'ALL') params.set('status', filter);
  if (search) params.set('q', search);
  const res = useApi<Payments>(`/admin/payments?${params.toString()}`);
  const d = res.data;
  const pages = d ? Math.max(1, Math.ceil(d.total / d.pageSize)) : 1;

  return (
    <AdminShell crumbs={[{ label: 'Payments', icon: CreditCardIcon }]}>
      <h1 className="text-2xl font-semibold tracking-tight">Payments</h1>
      <p className="mt-1 max-w-2xl text-sm text-neutral-600">Every payment attempt with Paystack. A payment is only treated as paid after we confirm it with Paystack. Late payments arrived after the order’s hold ran out and need a decision.</p>

      {d && d.failedWebhooks.length > 0 &&
      <section className="mt-5 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-900" aria-labelledby="hooks-heading">
          <h2 id="hooks-heading" className="flex items-center gap-2 font-medium"><AlertTriangleIcon className="h-4 w-4" aria-hidden="true" />Paystack messages we couldn’t handle</h2>
          <ul className="mt-2 flex flex-col gap-1 text-xs">
            {d.failedWebhooks.map((w) => <li key={w.eventId}>{when(w.receivedAt)} · {w.provider} · {w.error}</li>)}
          </ul>
          <p className="mt-2 text-xs">Paystack retries these automatically. If one keeps failing, check the order and the Paystack dashboard.</p>
        </section>
      }

      <div role="tablist" aria-label="Show" className="mt-5 flex flex-wrap gap-1">
        {FILTERS.map((f) =>
        <button key={f.id} role="tab" aria-selected={filter === f.id} onClick={() => {setFilter(f.id);setPage(1);}} className={`h-8 rounded-full px-3 text-sm font-medium ring-1 ${filter === f.id ? 'bg-ink text-white ring-ink' : 'bg-white text-neutral-700 ring-line hover:bg-canvas'}`}>
            {f.label}{f.count && d?.counts[f.count] !== undefined ? ` · ${d.counts[f.count]}` : ''}
          </button>
        )}
      </div>
      <form className="mt-3 flex gap-2" onSubmit={(e) => {e.preventDefault();setSearch(q.trim());setPage(1);}}>
        <label htmlFor="pay-q" className="sr-only">Payment reference or order number</label>
        <input id="pay-q" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Payment reference or order number" className="h-10 min-w-0 flex-1 rounded-lg border border-line bg-white px-3 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20" />
        <button type="submit" className="h-10 rounded-lg border border-line bg-white px-4 text-sm font-medium hover:bg-canvas">Search</button>
      </form>

      <div className="mt-4">
        {res.error ?
        <p role="alert" className="rounded-2xl border border-red-200 bg-red-50 px-6 py-6 text-sm text-red-800">{res.error.message}</p> :
        !d ?
        <p className="rounded-2xl border border-line bg-white px-6 py-16 text-center text-sm text-neutral-600" aria-busy="true">Loading…</p> :
        d.items.length === 0 ?
        <p className="rounded-2xl border border-dashed border-neutral-300 bg-white px-6 py-16 text-center text-sm text-neutral-600">Nothing here.</p> :

        <>
            <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-white">
              {d.items.map((p) =>
            <li key={p.reference}>
                  <Link to={`/admin/orders/${p.orderRef}`} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 hover:bg-canvas/60">
                    <span className="min-w-0">
                      <span className="block font-mono text-xs">{p.reference}</span>
                      <span className="block text-xs text-neutral-500">{p.orderRef} · {p.customer} · {when(p.confirmedAt ?? p.createdAt)}{p.orderPaymentStatus === 'LATE_PAYMENT_REVIEW' ? ' · late payment' : ''}</span>
                    </span>
                    <span className="flex items-center gap-3">
                      <Pill label={words(p.status === 'SUCCEEDED' ? 'paid' : p.status)} tone={TONE[p.status] ?? 'neutral'} />
                      <span className="w-24 text-right text-sm tabular-nums">{money(p.amountKobo)}</span>
                    </span>
                  </Link>
                </li>
            )}
            </ul>
            {pages > 1 &&
          <nav aria-label="Pages" className="mt-4 flex items-center justify-between">
                <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)} className="h-9 rounded-lg border border-line bg-white px-3 text-sm font-medium disabled:opacity-40">← Previous</button>
                <span className="text-sm text-neutral-600">Page {page} of {pages}</span>
                <button type="button" disabled={page >= pages} onClick={() => setPage(page + 1)} className="h-9 rounded-lg border border-line bg-white px-3 text-sm font-medium disabled:opacity-40">Next →</button>
              </nav>
          }
          </>
        }
      </div>
    </AdminShell>);

}
