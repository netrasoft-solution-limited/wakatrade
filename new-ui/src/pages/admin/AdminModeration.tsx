import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { CheckCircle2Icon, ChevronRightIcon, InboxIcon, ShieldCheckIcon, XIcon } from 'lucide-react';
import { AdminShell } from '../../components/admin/AdminShell';
import { Pill } from '../../components/merchant/OrderBadges';
import { formatNaira } from '../../lib/format';
import { naira } from '../../lib/api';
import { useApi } from '../../hooks/useApi';
import { timeAgo, useNow } from '../../hooks/useNow';

export type ModerationNotice = {notice: string;};

/** Review target: aim to clear the queue within a day (proposed; not yet agreed). */
const REVIEW_TARGET_HOURS = 24;

/** Queue row from GET /admin/moderation. */
type QueueItem = {
  kind: 'new' | 'edit';
  productId: string;
  version: number;
  name: string;
  imageUrl: string | null;
  priceFromKobo: number | null;
  store: {slug: string;name: string;status: string;};
  submittedAt: string;
  changed: string[] | null;
};

export const reviewPath = (productId: string) => `/admin/moderation/${productId}`;

export function AdminModeration() {
  const res = useApi<{counts: {new: number;edit: number;};items: QueueItem[];}>('/admin/moderation');
  const now = useNow(60_000);
  const location = useLocation();
  const [notice, setNotice] = useState((location.state as ModerationNotice | null)?.notice ?? '');

  // Oldest first (the server orders it), so nothing waits indefinitely.
  const queue = res.data?.items ?? [];

  return (
    <AdminShell crumbs={[{ label: 'Moderation', icon: ShieldCheckIcon }]}>
      <h1 className="text-2xl font-semibold tracking-tight">Listing moderation</h1>
      <p className="mt-1 text-sm text-neutral-600">
        New listings and changes to live listings wait here until reviewed. Live listings stay visible while their changes are reviewed.
      </p>

      <div aria-live="polite">
        {notice &&
        <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-brand/30 bg-brand-soft px-4 py-3 text-sm text-brand-dark">
            <CheckCircle2Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <p className="flex-1">{notice}</p>
            <button type="button" onClick={() => setNotice('')} aria-label="Dismiss" className="rounded p-0.5 hover:bg-white/60">
              <XIcon className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        }
      </div>

      <div className="mt-6 flex items-baseline justify-between gap-3">
        <h2 className="text-base font-semibold">
          Awaiting review <span className="ml-1 rounded-full bg-canvas px-2 py-0.5 text-xs font-medium tabular-nums text-neutral-700 ring-1 ring-line">{queue.length}</span>
        </h2>
        <Link to="/admin/audit" className="text-sm text-brand-dark hover:underline">Decision history</Link>
      </div>

      {res.error ?
      <p role="alert" className="mt-3 rounded-2xl border border-red-200 bg-red-50 px-6 py-6 text-sm text-red-800">{res.error.message}</p> :
      !res.data ?
      <p className="mt-3 rounded-2xl border border-line bg-white px-6 py-16 text-center text-sm text-neutral-600" aria-busy="true">Loading the queue…</p> :
      queue.length === 0 ?
      <div className="mt-3 flex flex-col items-center rounded-2xl border border-dashed border-neutral-300 bg-white px-6 py-16 text-center">
          <InboxIcon className="h-10 w-10 text-muted" aria-hidden="true" />
          <h3 className="mt-4 text-base font-semibold">Queue is clear</h3>
          <p className="mt-1 text-sm text-neutral-600">New submissions appear here as soon as merchants send them.</p>
        </div> :

      <ul className="mt-3 divide-y divide-line overflow-hidden rounded-2xl border border-line bg-white">
          {queue.map((p) => {
          const hours = (now - new Date(p.submittedAt).getTime()) / 3_600_000;
          const overdue = hours >= REVIEW_TARGET_HOURS;
          return (
            <li key={p.productId}>
                <Link to={reviewPath(p.productId)} className="flex items-center gap-4 px-4 py-3.5 hover:bg-canvas/70 focus:outline-none focus-visible:bg-canvas">
                  <div className="h-12 w-12 shrink-0 overflow-hidden rounded-lg bg-tile">
                    {p.imageUrl && <img src={p.imageUrl} alt="" className="h-full w-full object-contain mix-blend-multiply" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{p.name}</p>
                    <p className="mt-0.5 truncate text-xs text-neutral-600">
                      {p.store.name}
                      {p.priceFromKobo !== null && ` · from ${formatNaira(naira(p.priceFromKobo))}`}
                      {p.changed?.length ? ` · changed: ${p.changed.join(', ')}` : ''}
                    </p>
                  </div>
                  <div className="hidden flex-col items-end gap-1 sm:flex">
                    {p.kind === 'edit' ? <Pill label="Edit to live listing" tone="blue" /> : <Pill label="New listing" tone="amber" />}
                    <span className={`text-xs ${overdue ? 'font-medium text-red-700' : 'text-neutral-600'}`}>
                      Waiting {timeAgo(p.submittedAt, now).replace(' ago', '')}
                    </span>
                  </div>
                  <ChevronRightIcon className="h-4 w-4 shrink-0 text-neutral-400" aria-hidden="true" />
                </Link>
              </li>);

        })}
        </ul>
      }
    </AdminShell>);

}
