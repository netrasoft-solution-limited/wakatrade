import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { FlagIcon, StarIcon } from 'lucide-react';
import { PortalHeader } from '../components/portal/PortalHeader';
import { PortalSidebar } from '../components/portal/PortalSidebar';
import { LoadProblem } from '../components/storefront/LoadState';
import { useApi } from '../hooks/useApi';
import { api, errorMessage } from '../lib/api';

type Filter = 'all' | 'unreplied' | 'low';
type Item = {
  id: string;
  product: {id: string;name: string;};
  orderRef: string;
  name: string;
  rating: number;
  body: string;
  at: string;
  status: 'PUBLISHED' | 'HIDDEN';
  reply: string | null;
  repliedAt: string | null;
  reported: boolean;
  moderationNote: string | null;
};
type Result = {
  summary: {average: number | null;count: number;unreplied: number;distribution: Record<string, number>;};
  hasMore: boolean;
  items: Item[];
};

const FILTERS: {id: Filter;label: string;}[] = [
{ id: 'all', label: 'All' },
{ id: 'unreplied', label: 'Needs a reply' },
{ id: 'low', label: '1–2 stars' }];

const date = (iso: string) => new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' });
const starText = (n: number) => '★'.repeat(n) + '☆'.repeat(5 - n);

/** Seller Centre → Reviews: what customers said, and public replies. */
export function MerchantReviews() {
  const [params] = useSearchParams();
  const focus = params.get('focus');
  const [filter, setFilter] = useState<Filter>('all');
  const res = useApi<Result>(`/merchant/reviews?filter=${filter}`);
  const r = res.data;

  // Opened from a notification: scroll to that review.
  useEffect(() => {
    if (focus && r) document.getElementById(`review-${focus}`)?.scrollIntoView({ block: 'center' });
  }, [focus, r]);

  return (
    <div className="flex min-h-screen w-full bg-canvas font-sans text-ink">
      <PortalSidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <PortalHeader crumbs={[{ label: 'Reviews', icon: StarIcon }]} />
        <main className="mx-auto w-full max-w-5xl flex-1 p-4 sm:p-6">
          <h1 className="text-2xl font-semibold tracking-tight">Reviews</h1>
          <p className="mt-1 text-sm text-neutral-600">From customers who received your items. Replies are public on the product page; a thoughtful reply to a bad review reassures future buyers.</p>

          {r &&
          <section aria-label="Summary" className="mt-6 grid gap-4 sm:grid-cols-[220px_1fr_200px]">
              <div className="rounded-2xl border border-line bg-white p-4">
                <p className="text-sm text-neutral-600">Average rating</p>
                <p className="mt-1 text-3xl font-semibold tabular-nums">{r.summary.average?.toFixed(1) ?? '—'}<span className="text-base font-normal text-neutral-500"> / 5</span></p>
                <p className="text-xs text-neutral-500">{r.summary.count} {r.summary.count === 1 ? 'review' : 'reviews'}</p>
              </div>
              <div className="rounded-2xl border border-line bg-white p-4">
                <ul className="flex flex-col gap-1 text-sm">
                  {[5, 4, 3, 2, 1].map((star) => {
                  const n = r.summary.distribution[star] ?? 0;
                  return (
                    <li key={star} className="flex items-center gap-2">
                        <span className="w-8 tabular-nums text-neutral-600">{star} ★</span>
                        <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-canvas"><span className="block h-full rounded-full bg-brand" style={{ width: `${r.summary.count ? n / r.summary.count * 100 : 0}%` }} /></span>
                        <span className="w-6 text-right tabular-nums text-neutral-500">{n}</span>
                      </li>);

                })}
                </ul>
              </div>
              <div className="rounded-2xl border border-line bg-white p-4">
                <p className="text-sm text-neutral-600">Waiting for your reply</p>
                <p className={`mt-1 text-3xl font-semibold tabular-nums ${r.summary.unreplied ? 'text-amber-700' : ''}`}>{r.summary.unreplied}</p>
              </div>
            </section>
          }

          <div role="tablist" aria-label="Show" className="mt-6 flex gap-1">
            {FILTERS.map((f) =>
            <button key={f.id} role="tab" aria-selected={filter === f.id} onClick={() => setFilter(f.id)} className={`h-8 rounded-full px-3 text-sm font-medium ring-1 ${filter === f.id ? 'bg-ink text-white ring-ink' : 'bg-white text-neutral-700 ring-line hover:bg-canvas'}`}>
                {f.label}
              </button>
            )}
          </div>

          <div className="mt-4">
            {res.error ?
            <LoadProblem error={res.error} onRetry={() => void res.reload()} /> :
            !r ?
            <p className="rounded-2xl border border-line bg-white px-6 py-16 text-center text-sm text-neutral-600" aria-busy="true">Loading…</p> :
            r.items.length === 0 ?
            <div className="flex flex-col items-center rounded-2xl border border-dashed border-neutral-300 bg-white px-6 py-16 text-center">
                <StarIcon className="h-10 w-10 text-muted" aria-hidden="true" />
                <p className="mt-3 text-sm text-neutral-600">{filter === 'all' ? 'No reviews yet. Customers can review items after delivery.' : 'Nothing here.'}</p>
              </div> :

            <ul className="flex flex-col gap-3">
                {r.items.map((it) => <ReviewCard key={it.id} item={it} focused={focus === it.id} onChanged={() => void res.reload()} />)}
              </ul>
            }
          </div>
        </main>
      </div>
    </div>);

}

function ReviewCard({ item: it, focused, onChanged }: {item: Item;focused: boolean;onChanged: () => void;}) {
  const [mode, setMode] = useState<'reply' | 'report' | null>(null);
  const [text, setText] = useState(it.reply ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const hidden = it.status === 'HIDDEN';

  const run = (path: string, method: 'PUT' | 'POST', body: object) => {
    setBusy(true);
    setError('');
    api(path, { method, body }).
    then(() => {setMode(null);onChanged();}).
    catch((e: unknown) => setError(errorMessage(e))).
    finally(() => setBusy(false));
  };

  return (
    <li id={`review-${it.id}`} className={`rounded-2xl border bg-white p-4 ${focused ? 'border-brand ring-2 ring-brand/20' : 'border-line'} ${hidden ? 'opacity-70' : ''}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm">
          <span className={`tabular-nums ${it.rating <= 2 ? 'text-red-700' : 'text-amber-600'}`} aria-label={`${it.rating} out of 5 stars`}>{starText(it.rating)}</span>
          <span className="ml-2 font-medium">{it.name}</span>
          <span className="text-neutral-500"> on </span>
          <Link to={`/merchant/products/${it.product.id}/edit`} className="font-medium hover:underline">{it.product.name}</Link>
        </p>
        <p className="text-xs text-neutral-500">{date(it.at)} · <Link to={`/merchant/orders/${it.orderRef}`} className="hover:underline">{it.orderRef}</Link></p>
      </div>
      {it.body ? <p className="mt-2 whitespace-pre-line text-sm text-neutral-800">{it.body}</p> : <p className="mt-2 text-sm italic text-neutral-500">No comment, just a rating.</p>}

      {hidden && <p className="mt-2 rounded-lg bg-canvas px-3 py-2 text-xs text-neutral-600">Hidden by WakaTrade{it.moderationNote ? `: ${it.moderationNote}` : ''}. Not shown or counted.</p>}
      {it.reported && !hidden && <p className="mt-2 flex items-center gap-1 text-xs text-neutral-500"><FlagIcon className="h-3 w-3" aria-hidden="true" /> Reported to WakaTrade — they’ll review it.</p>}

      {it.reply && mode !== 'reply' &&
      <div className="mt-3 rounded-lg bg-brand-soft/50 px-3 py-2 text-sm">
          <p className="text-xs font-medium text-brand-dark">Your public reply</p>
          <p className="mt-0.5 whitespace-pre-line text-neutral-800">{it.reply}</p>
        </div>
      }

      {!hidden && mode === null &&
      <div className="mt-3 flex gap-2">
          <button type="button" onClick={() => setMode('reply')} className="h-8 rounded-lg border border-line px-3 text-xs font-medium hover:bg-canvas">{it.reply ? 'Edit reply' : 'Reply publicly'}</button>
          {!it.reported && <button type="button" onClick={() => setMode('report')} className="h-8 rounded-lg px-3 text-xs font-medium text-neutral-600 hover:bg-canvas">Report to WakaTrade</button>}
        </div>
      }

      {mode === 'reply' &&
      <form className="mt-3" onSubmit={(e) => {e.preventDefault();run(`/merchant/reviews/${it.id}/reply`, 'PUT', { text });}}>
          <label htmlFor={`reply-${it.id}`} className="text-xs font-medium">Public reply (the customer is told on WhatsApp the first time)</label>
          <textarea id={`reply-${it.id}`} rows={3} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} className="mt-1 w-full rounded-lg border border-line px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20" />
          <div className="mt-2 flex gap-2">
            <button type="submit" disabled={busy || text.trim().length < 2} className="h-8 rounded-lg bg-brand-dark px-3 text-xs font-medium text-white hover:bg-brand disabled:opacity-50">{busy ? 'Saving…' : 'Post reply'}</button>
            <button type="button" onClick={() => setMode(null)} className="h-8 rounded-lg px-3 text-xs font-medium hover:bg-canvas">Cancel</button>
          </div>
        </form>
      }

      {mode === 'report' &&
      <ReportForm busy={busy} onCancel={() => setMode(null)} onSubmit={(reason) => run(`/merchant/reviews/${it.id}/report`, 'POST', { reason })} />
      }
      {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
    </li>);

}

function ReportForm({ busy, onCancel, onSubmit }: {busy: boolean;onCancel: () => void;onSubmit: (reason: string) => void;}) {
  const [reason, setReason] = useState('');
  return (
    <form className="mt-3" onSubmit={(e) => {e.preventDefault();onSubmit(reason);}}>
      <label htmlFor="report-reason" className="text-xs font-medium">Why should WakaTrade look at this? (abusive, false, or not about the product)</label>
      <input id="report-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} className="mt-1 h-9 w-full rounded-lg border border-line px-3 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20" />
      <div className="mt-2 flex gap-2">
        <button type="submit" disabled={busy || reason.trim().length < 5} className="h-8 rounded-lg bg-ink px-3 text-xs font-medium text-white disabled:opacity-50">{busy ? 'Sending…' : 'Send report'}</button>
        <button type="button" onClick={onCancel} className="h-8 rounded-lg px-3 text-xs font-medium hover:bg-canvas">Cancel</button>
      </div>
    </form>);

}
