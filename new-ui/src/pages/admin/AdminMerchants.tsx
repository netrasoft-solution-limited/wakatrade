import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRightIcon, InboxIcon, StoreIcon } from 'lucide-react';
import { AdminShell } from '../../components/admin/AdminShell';
import { Pill } from '../../components/merchant/OrderBadges';
import { useApi } from '../../hooks/useApi';
import { timeAgo, useNow } from '../../hooks/useNow';
import type { MerchantStatus } from '../../state/AuthStore';
import { STATUS_LABEL, statusTone } from '../../data/merchantStatus';

export type MerchantRow = {
  id: string;
  slug: string;
  name: string;
  city: string;
  state: string;
  status: MerchantStatus;
  sells: string | null;
  owner: string | null;
  products: number;
  submittedAt: string | null;
  reviewedAt: string | null;
};

const TABS: {status: MerchantStatus;label: string;}[] = [
{ status: 'PENDING_VERIFICATION', label: 'To review' },
{ status: 'APPROVED', label: 'Approved' },
{ status: 'SUSPENDED', label: 'Suspended' },
{ status: 'REJECTED', label: 'Rejected' }];


/** Merchant verification queue (PRD §8.1, §9): oldest applications first. */
export function AdminMerchants() {
  const [tab, setTab] = useState<MerchantStatus>('PENDING_VERIFICATION');
  const res = useApi<{counts: Partial<Record<MerchantStatus, number>>;items: MerchantRow[];}>(`/admin/merchants?status=${tab}`);
  const now = useNow(60_000);
  const rows = res.data?.items ?? [];

  return (
    <AdminShell crumbs={[{ label: 'Merchants', icon: StoreIcon }]}>
      <h1 className="text-2xl font-semibold tracking-tight">Merchants</h1>
      <p className="mt-1 text-sm text-neutral-600">New stores can prepare drafts but can’t publish listings until you approve them.</p>

      <div role="tablist" aria-label="Merchant status" className="mt-6 flex flex-wrap gap-2">
        {TABS.map((t) =>
        <button
          key={t.status}
          role="tab"
          aria-selected={tab === t.status}
          onClick={() => setTab(t.status)}
          className={`h-9 rounded-full px-4 text-sm font-medium ring-1 ${tab === t.status ? 'bg-ink text-white ring-ink' : 'bg-white text-neutral-700 ring-line hover:bg-canvas'}`}>

            {t.label}
            <span className="ml-1.5 tabular-nums opacity-80">{res.data?.counts[t.status] ?? 0}</span>
          </button>
        )}
      </div>

      {res.error ?
      <p role="alert" className="mt-4 rounded-2xl border border-red-200 bg-red-50 px-6 py-6 text-sm text-red-800">{res.error.message}</p> :
      !res.data ?
      <p className="mt-4 rounded-2xl border border-line bg-white px-6 py-16 text-center text-sm text-neutral-600" aria-busy="true">Loading…</p> :
      rows.length === 0 ?
      <div className="mt-4 flex flex-col items-center rounded-2xl border border-dashed border-neutral-300 bg-white px-6 py-16 text-center">
          <InboxIcon className="h-10 w-10 text-muted" aria-hidden="true" />
          <h2 className="mt-4 text-base font-semibold">{tab === 'PENDING_VERIFICATION' ? 'No applications waiting' : 'Nothing here yet'}</h2>
          <p className="mt-1 text-sm text-neutral-600">New sign-ups from {window.location.host}/sell/start appear here.</p>
        </div> :

      <ul className="mt-4 divide-y divide-line overflow-hidden rounded-2xl border border-line bg-white">
          {rows.map((m) =>
        <li key={m.id}>
              <Link to={`/admin/merchants/${m.id}`} className="flex items-center gap-4 px-5 py-4 hover:bg-canvas">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    {m.name}
                    <Pill label={STATUS_LABEL[m.status]} tone={statusTone(m.status)} />
                  </p>
                  <p className="mt-0.5 truncate text-sm text-neutral-600">
                    {[m.sells, `${m.city}, ${m.state}`, m.owner && `Owner: ${m.owner}`].filter(Boolean).join(' · ')}
                  </p>
                </div>
                <p className="hidden shrink-0 text-right text-xs text-neutral-500 sm:block">
                  {m.submittedAt ? `Applied ${timeAgo(m.submittedAt, now)}` : ''}
                  <br />
                  {m.products} {m.products === 1 ? 'listing' : 'listings'}
                </p>
                <ChevronRightIcon className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
              </Link>
            </li>
        )}
        </ul>
      }
    </AdminShell>);

}
