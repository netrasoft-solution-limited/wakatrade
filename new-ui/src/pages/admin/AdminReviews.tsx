import { useState } from 'react';
import { Link } from 'react-router-dom';
import { InboxIcon, StarIcon } from 'lucide-react';
import { AdminShell } from '../../components/admin/AdminShell';
import { Pill } from '../../components/merchant/OrderBadges';
import { useApi } from '../../hooks/useApi';
import { api, errorMessage } from '../../lib/api';

type Reported = {
  id: string;
  product: {id: string;name: string;};
  store: string;
  orderRef: string;
  name: string;
  rating: number;
  body: string;
  at: string;
  reportedAt: string;
  reportReason: string;
  status: 'PUBLISHED' | 'HIDDEN';
  moderationNote: string | null;
};

/** Admin → Reviews: reviews that stores reported. Hide, restore or dismiss the report (audited). */
export function AdminReviews() {
  const res = useApi<Reported[]>('/admin/reviews');
  const rows = res.data ?? [];

  return (
    <AdminShell crumbs={[{ label: 'Reviews', icon: StarIcon }]}>
      <h1 className="text-2xl font-semibold tracking-tight">Reported reviews</h1>
      <p className="mt-1 text-sm text-neutral-600">
        Stores report reviews they think are abusive or false. Hide only reviews that break the rules; an honest bad review stays up.
      </p>
      <div className="mt-6">
        {res.error ?
        <p role="alert" className="rounded-2xl border border-red-200 bg-red-50 px-6 py-6 text-sm text-red-800">{res.error.message}</p> :
        !res.data ?
        <p className="rounded-2xl border border-line bg-white px-6 py-16 text-center text-sm text-neutral-600" aria-busy="true">Loading…</p> :
        rows.length === 0 ?
        <div className="flex flex-col items-center rounded-2xl border border-dashed border-neutral-300 bg-white px-6 py-16 text-center">
            <InboxIcon className="h-10 w-10 text-muted" aria-hidden="true" />
            <p className="mt-3 text-sm text-neutral-600">No reported reviews.</p>
          </div> :

        <ul className="flex flex-col gap-3">
            {rows.map((r) => <ReportedCard key={r.id} r={r} onChanged={() => void res.reload()} />)}
          </ul>
        }
      </div>
    </AdminShell>);

}

function ReportedCard({ r, onChanged }: {r: Reported;onChanged: () => void;}) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const decide = (action: 'hide' | 'restore' | 'dismiss') => {
    setBusy(true);
    setError('');
    api(`/admin/reviews/${r.id}/moderate`, { body: { action, note } }).
    then(onChanged).
    catch((e: unknown) => setError(errorMessage(e))).
    finally(() => setBusy(false));
  };
  return (
    <li className="rounded-2xl border border-line bg-white p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm">
          <span className="text-amber-600">{'★'.repeat(r.rating)}{'☆'.repeat(5 - r.rating)}</span>
          <span className="ml-2 font-medium">{r.name}</span> on <Link to={`/product/${r.product.id}`} className="font-medium hover:underline">{r.product.name}</Link> · {r.store}
        </p>
        <Pill label={r.status === 'HIDDEN' ? 'Hidden' : 'Visible'} tone={r.status === 'HIDDEN' ? 'neutral' : 'amber'} />
      </div>
      <p className="mt-2 whitespace-pre-line text-sm text-neutral-800">{r.body || <span className="italic text-neutral-500">No comment.</span>}</p>
      <p className="mt-2 rounded-lg bg-canvas px-3 py-2 text-xs text-neutral-700"><span className="font-medium">Store’s report:</span> {r.reportReason}</p>
      {r.moderationNote && <p className="mt-1 text-xs text-neutral-500">Last decision note: {r.moderationNote}</p>}
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <label className="min-w-[240px] flex-1 text-xs font-medium">Decision note (kept in the audit log)
          <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} className="mt-1 h-9 w-full rounded-lg border border-line px-3 text-sm font-normal focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20" />
        </label>
        {r.status === 'PUBLISHED' ?
        <>
            <button type="button" disabled={busy || note.trim().length < 5} onClick={() => decide('hide')} className="h-9 rounded-lg bg-red-700 px-3 text-sm font-medium text-white hover:bg-red-800 disabled:opacity-50">Hide review</button>
            <button type="button" disabled={busy || note.trim().length < 5} onClick={() => decide('dismiss')} className="h-9 rounded-lg border border-line px-3 text-sm font-medium hover:bg-canvas disabled:opacity-50">Keep it (dismiss report)</button>
          </> :
        <button type="button" disabled={busy || note.trim().length < 5} onClick={() => decide('restore')} className="h-9 rounded-lg border border-line px-3 text-sm font-medium hover:bg-canvas disabled:opacity-50">Restore review</button>
        }
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
    </li>);

}
