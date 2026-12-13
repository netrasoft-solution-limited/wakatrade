import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { InboxIcon, LifeBuoyIcon } from 'lucide-react';
import { AdminShell } from '../../components/admin/AdminShell';
import { Pill } from '../../components/merchant/OrderBadges';
import { CaseThread } from '../../components/support/CaseThread';
import { CASE_STATUS, type CaseDetail, type CaseStatus, type CaseSummary } from '../../data/support';
import { useApi } from '../../hooks/useApi';

type Filter = CaseStatus | 'ALL';
type Inbox = {counts: {open: number;answered: number;resolved: number;};items: (CaseSummary & {store: {name: string;slug: string;} | null;customer: {name: string;} | null;})[];};

const FILTERS: {id: Filter;label: string;count?: keyof Inbox['counts'];}[] = [
{ id: 'OPEN', label: 'Needs reply', count: 'open' },
{ id: 'ANSWERED', label: 'Waiting for store', count: 'answered' },
{ id: 'RESOLVED', label: 'Resolved', count: 'resolved' },
{ id: 'ALL', label: 'All' }];


/** How long a case has waited, e.g. "3h" or "2d". */
const waited = (iso: string) => {
  const h = Math.floor((Date.now() - new Date(iso).getTime()) / 3_600_000);
  return h < 1 ? 'under 1h' : h < 48 ? `${h}h` : `${Math.floor(h / 24)}d`;
};

/** Admin → Support: seller cases, longest-waiting first. */
export function AdminSupport() {
  const [filter, setFilter] = useState<Filter>('OPEN');
  const res = useApi<Inbox>(`/admin/support/cases?status=${filter}`);
  const d = res.data;

  return (
    <AdminShell crumbs={[{ label: 'Support', icon: LifeBuoyIcon }]}>
      <h1 className="text-2xl font-semibold tracking-tight">Seller support</h1>
      <p className="mt-1 text-sm text-neutral-600">Requests from stores (Seller Centre → Help) and from customers about their orders (“Get help with this order”). Stores are told in the Seller Centre and by email when you reply. We answer Monday to Saturday, 8am to 8pm.</p>

      <div role="tablist" aria-label="Show" className="mt-6 flex flex-wrap gap-1">
        {FILTERS.map((f) =>
        <button key={f.id} role="tab" aria-selected={filter === f.id} onClick={() => setFilter(f.id)} className={`h-8 rounded-full px-3 text-sm font-medium ring-1 ${filter === f.id ? 'bg-ink text-white ring-ink' : 'bg-white text-neutral-700 ring-line hover:bg-canvas'}`}>
            {f.label}{f.count && d ? ` · ${d.counts[f.count]}` : ''}
          </button>
        )}
      </div>

      <div className="mt-4">
        {res.error ?
        <p role="alert" className="rounded-2xl border border-red-200 bg-red-50 px-6 py-6 text-sm text-red-800">{res.error.message}</p> :
        !d ?
        <p className="rounded-2xl border border-line bg-white px-6 py-16 text-center text-sm text-neutral-600" aria-busy="true">Loading…</p> :
        d.items.length === 0 ?
        <div className="flex flex-col items-center rounded-2xl border border-dashed border-neutral-300 bg-white px-6 py-16 text-center">
            <InboxIcon className="h-10 w-10 text-muted" aria-hidden="true" />
            <p className="mt-3 text-sm text-neutral-600">{filter === 'OPEN' ? 'No store is waiting for a reply.' : 'Nothing here.'}</p>
          </div> :

        <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-white">
            {d.items.map((c) => {
            const st = CASE_STATUS[c.status];
            return (
              <li key={c.ref}>
                  <Link to={`/admin/support/${c.ref}`} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 hover:bg-canvas/60">
                    <span className="min-w-0">
                      <span className="block text-sm font-medium">{c.subject}</span>
                      <span className="mt-0.5 block text-xs text-neutral-500">{c.store ? c.store.name : `Customer: ${c.customer?.name ?? 'unknown'}`} · {c.store ? c.topicLabel : 'Order help'}{c.orderRef ? ` · ${c.orderRef}` : ''} · {c.ref}</span>
                    </span>
                    <span className="flex items-center gap-3 text-xs text-neutral-500">
                      {c.status === 'OPEN' && <span className="tabular-nums">waiting {waited(c.lastMessageAt)}</span>}
                      <Pill label={st.staff} tone={st.tone} />
                    </span>
                  </Link>
                </li>);

          })}
          </ul>
        }
      </div>
    </AdminShell>);

}

/** Admin → Support → one case. */
export function AdminSupportCase() {
  const { ref = '' } = useParams();
  const res = useApi<CaseDetail>(`/admin/support/cases/${encodeURIComponent(ref)}`);
  const [c, setC] = useState<CaseDetail>();
  useEffect(() => {
    if (res.data) setC(res.data);
  }, [res.data]);

  return (
    <AdminShell crumbs={[{ label: 'Support', icon: LifeBuoyIcon, to: '/admin/support' }, { label: ref }]}>
      <Link to="/admin/support" className="text-sm text-neutral-600 hover:text-ink">← All cases</Link>
      <div className="mt-4 max-w-3xl">
        {res.error ?
        <p role="alert" className="rounded-2xl border border-red-200 bg-red-50 px-6 py-6 text-sm text-red-800">{res.error.message}</p> :
        !c ?
        <p className="rounded-2xl border border-line bg-white px-6 py-16 text-center text-sm text-neutral-600" aria-busy="true">Loading…</p> :
        <CaseThread c={c} side="staff" base={`/admin/support/cases/${c.ref}`} onChanged={setC} />
        }
      </div>
    </AdminShell>);

}
