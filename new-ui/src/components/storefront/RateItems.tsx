import { useState } from 'react';
import { StarIcon } from 'lucide-react';
import { useApi } from '../../hooks/useApi';
import { api, errorMessage } from '../../lib/api';

type OrderReviews = {
  stores: {
    subRef: string;
    store: string;
    canReview: boolean;
    reason: string | null;
    products: {
      productId: string;
      name: string;
      imageUrl: string | null;
      review: {rating: number;body: string;status: 'PUBLISHED' | 'HIDDEN';reply: string | null;} | null;
    }[];
  }[];
};

/** "Rate your items" on the order page, once a store has delivered. */
export function RateItems({ orderRef }: {orderRef: string;}) {
  const res = useApi<OrderReviews>(`/orders/${encodeURIComponent(orderRef)}/reviews`);
  const stores = res.data?.stores.filter((s) => s.canReview || s.products.some((p) => p.review)) ?? [];
  if (!stores.length) return null;

  return (
    <section className="mt-8 rounded border border-neutral-200 p-5">
      <h2 className="text-xl font-medium">Rate your items</h2>
      <p className="mt-1 text-sm text-neutral-600">Your review helps other shoppers and the seller. It shows your first name and initial only.</p>
      <div className="mt-4 flex flex-col gap-6">
        {stores.map((s) =>
        <div key={s.subRef}>
            <p className="text-sm font-medium">{s.store}</p>
            {!s.canReview && s.reason && <p className="mt-1 text-xs text-neutral-500">{s.reason}</p>}
            <ul className="mt-2 flex flex-col gap-4">
              {s.products.map((p) =>
            <ItemReview key={p.productId} orderRef={orderRef} subRef={s.subRef} item={p} open={s.canReview} onSaved={res.set} />
            )}
            </ul>
          </div>
        )}
      </div>
    </section>);

}

function ItemReview({ orderRef, subRef, item, open, onSaved }: {
  orderRef: string;subRef: string;item: OrderReviews['stores'][number]['products'][number];open: boolean;onSaved: (r: OrderReviews) => void;
}) {
  const [rating, setRating] = useState(item.review?.rating ?? 0);
  const [body, setBody] = useState(item.review?.body ?? '');
  const [editing, setEditing] = useState(!item.review);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const hidden = item.review?.status === 'HIDDEN';
  const names = ['', 'Poor', 'Fair', 'Good', 'Very good', 'Excellent'];

  const save = () => {
    setBusy(true);
    setError('');
    api<OrderReviews>(`/orders/${encodeURIComponent(orderRef)}/reviews`, { method: 'PUT', body: { subRef, productId: item.productId, rating, body } }).
    then((r) => {onSaved(r);setEditing(false);}).
    catch((e: unknown) => setError(errorMessage(e))).
    finally(() => setBusy(false));
  };

  return (
    <li className="flex gap-3">
      <img src={item.imageUrl ?? undefined} alt="" className="h-14 w-14 shrink-0 rounded bg-market-paper object-contain mix-blend-multiply" />
      <div className="min-w-0 flex-1">
        <p className="text-sm">{item.name}</p>
        {hidden ?
        <p className="mt-1 text-xs text-neutral-500">This review was removed by WakaTrade.</p> :
        !editing && item.review ?
        <div className="mt-1 text-sm">
            <p className="text-market-amber" aria-label={`${item.review.rating} out of 5 stars`}>{'★'.repeat(item.review.rating)}<span className="text-neutral-300">{'★'.repeat(5 - item.review.rating)}</span></p>
            {item.review.body && <p className="mt-1 text-neutral-700">{item.review.body}</p>}
            {item.review.reply && <p className="mt-2 rounded bg-market-paper px-3 py-2 text-xs text-neutral-700"><span className="font-medium">Seller’s reply:</span> {item.review.reply}</p>}
            {open && <button type="button" onClick={() => setEditing(true)} className="mt-1 text-xs underline">Edit review</button>}
          </div> :
        open ?
        <form className="mt-1" onSubmit={(e) => {e.preventDefault();save();}}>
            <fieldset>
              <legend className="sr-only">Your rating for {item.name}</legend>
              <div className="flex items-center gap-1">
                {[1, 2, 3, 4, 5].map((n) =>
              <label key={n} className="cursor-pointer">
                    <input type="radio" name={`rate-${subRef}-${item.productId}`} value={n} checked={rating === n} onChange={() => setRating(n)} className="peer sr-only" />
                    <StarIcon className={`h-6 w-6 peer-focus-visible:ring-2 peer-focus-visible:ring-market-amber ${n <= rating ? 'fill-market-amber text-market-amber' : 'text-neutral-300'}`} aria-hidden="true" />
                    <span className="sr-only">{n} {n === 1 ? 'star' : 'stars'} ({names[n]})</span>
                  </label>
              )}
                {rating > 0 && <span className="ml-2 text-xs text-neutral-600">{names[rating]}</span>}
              </div>
            </fieldset>
            <label className="sr-only" htmlFor={`body-${subRef}-${item.productId}`}>What did you think?</label>
            <textarea
            id={`body-${subRef}-${item.productId}`}
            rows={2}
            maxLength={1000}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="What did you think? (optional)"
            className="mt-2 w-full rounded-sm border border-neutral-300 px-3 py-2 text-sm focus:border-market-ink focus:outline-none focus:ring-2 focus:ring-market-amber/40" />

            {error && <p role="alert" className="mt-1 text-sm text-red-700">{error}</p>}
            <button type="submit" disabled={busy || rating === 0} className="mt-2 h-9 rounded-sm bg-market-ink px-4 text-sm font-medium text-white hover:bg-black disabled:opacity-50">
              {busy ? 'Saving…' : item.review ? 'Save changes' : 'Post review'}
            </button>
          </form> :
        null}
      </div>
    </li>);

}
