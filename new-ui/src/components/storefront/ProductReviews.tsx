import { useEffect, useState } from 'react';
import { BadgeCheckIcon } from 'lucide-react';
import { api } from '../../lib/api';
import { Stars } from './Stars';

type Page = {
  average: number | null;
  count: number;
  distribution: Record<string, number>;
  hasMore: boolean;
  items: {id: string;name: string;rating: number;body: string;at: string;edited: boolean;reply: {body: string;at: string;store: string;} | null;}[];
};

const date = (iso: string) => new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' });

/** Reviews from verified buyers, with the store's replies (product page). */
export function ProductReviews({ productId }: {productId: string;}) {
  const [data, setData] = useState<Page | null>(null);
  const [page, setPage] = useState(1);

  useEffect(() => {
    api<Page>(`/products/${productId}/reviews?page=${page}`).
    then((p) => setData((d) => page > 1 && d ? { ...p, items: [...d.items, ...p.items] } : p)).
    catch(() => undefined);
  }, [productId, page]);

  if (!data) return null;
  return (
    <section id="reviews" className="mt-12 border-t border-neutral-100 pt-8" aria-labelledby="reviews-heading">
      <h2 id="reviews-heading" className="text-xl font-medium">Customer reviews</h2>
      {data.count === 0 ?
      <p className="mt-2 text-sm text-neutral-600">No reviews yet. Only customers who received this item can review it.</p> :

      <div className="mt-4 grid gap-8 md:grid-cols-[240px_1fr]">
          <div>
            <p className="flex items-center gap-2">
              <span className="text-4xl font-medium tabular-nums">{data.average?.toFixed(1)}</span>
              <span className="flex flex-col">
                <Stars value={data.average ?? 0} size="md" />
                <span className="text-xs text-neutral-500">{data.count} {data.count === 1 ? 'review' : 'reviews'}</span>
              </span>
            </p>
            <ul className="mt-4 flex flex-col gap-1.5 text-sm">
              {[5, 4, 3, 2, 1].map((star) => {
              const n = data.distribution[star] ?? 0;
              return (
                <li key={star} className="flex items-center gap-2">
                    <span className="w-8 tabular-nums text-neutral-600">{star} ★</span>
                    <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-neutral-100">
                      <span className="block h-full rounded-full bg-market-amber" style={{ width: `${data.count ? n / data.count * 100 : 0}%` }} />
                    </span>
                    <span className="w-6 text-right tabular-nums text-neutral-500">{n}</span>
                  </li>);

            })}
            </ul>
            <p className="mt-4 flex items-start gap-1.5 text-xs text-neutral-500">
              <BadgeCheckIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> Every review is from a customer who bought and received this item on WakaTrade.
            </p>
          </div>

          <ul className="flex flex-col divide-y divide-neutral-100">
            {data.items.map((r) =>
          <li key={r.id} className="py-4 first:pt-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Stars value={r.rating} />
                  <span className="text-sm font-medium">{r.name}</span>
                  <span className="text-xs text-neutral-500">· {date(r.at)}{r.edited ? ' · edited' : ''}</span>
                </div>
                {r.body && <p className="mt-1.5 whitespace-pre-line text-sm text-neutral-700">{r.body}</p>}
                {r.reply &&
            <div className="mt-3 rounded bg-market-paper px-3 py-2 text-sm">
                    <p className="text-xs font-medium text-market-ink">Reply from {r.reply.store}</p>
                    <p className="mt-0.5 whitespace-pre-line text-neutral-700">{r.reply.body}</p>
                  </div>
            }
              </li>
          )}
          </ul>
        </div>
      }
      {data.hasMore &&
      <button type="button" onClick={() => setPage((p) => p + 1)} className="mt-4 h-10 rounded-sm border border-neutral-300 px-4 text-sm font-medium hover:bg-neutral-50">
          Show more reviews
        </button>
      }
    </section>);

}
