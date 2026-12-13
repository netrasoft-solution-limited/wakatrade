import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { BadgeCheckIcon, MapPinIcon, MessageCircleIcon, StoreIcon, TagIcon, TruckIcon } from 'lucide-react';
import { pageTitle } from '../components/RouteTitle';
import { ProductTile } from '../components/storefront/ProductTile';
import { StoreLayout } from '../components/storefront/StoreLayout';
import { Stars } from '../components/storefront/Stars';
import { fromSummary, type ApiPage, type ApiSummary } from '../data/catalogue';
import { useApi } from '../hooks/useApi';
import { useShopperState, whatsappShare } from '../hooks/useShopperState';
import { api, errorMessage, naira } from '../lib/api';
import { formatNaira } from '../lib/format';

type Store = {
  slug: string;
  name: string;
  city: string;
  state: string;
  verified: boolean;
  sells: string | null;
  since: string | null;
  listings: number;
  rating: {average: number;count: number;} | null;
  pickupAddress: string | null;
  deliveryRates: {state: string;feeKobo: number;etaText: string;}[];
};
type Sort = 'popular' | 'newest' | 'price-asc' | 'price-desc';
const PAGE = 24;

/** A store's own page: who they are, where they deliver, and everything they sell. */
export function StorePage() {
  const { slug = '' } = useParams();
  const res = useApi<Store>(`/stores/${encodeURIComponent(slug)}`);
  const offers = useApi<{name: string;label: string;}[]>(`/stores/${encodeURIComponent(slug)}/promotions`).data ?? [];
  const s = res.data;
  const [shopperState] = useShopperState();
  const [showStates, setShowStates] = useState(false);
  const [sort, setSort] = useState<Sort>('popular');
  const [items, setItems] = useState<ApiSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (s) document.title = pageTitle(s.name);
  }, [s]);

  // A new sort starts again from the first page.
  useEffect(() => {
    setItems([]);
    setPage(1);
  }, [sort, slug]);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError('');
    api<ApiPage<ApiSummary>>(`/stores/${encodeURIComponent(slug)}/products?page=${page}&pageSize=${PAGE}&sort=${sort}`).
    then((r) => {
      if (!live) return;
      setItems((prev) => page === 1 ? r.items : [...prev, ...r.items]);
      setTotal(r.total);
    }).
    catch((e: unknown) => live && setError(errorMessage(e))).
    finally(() => live && setLoading(false));
    return () => {live = false;};
  }, [slug, sort, page]);

  if (res.error?.status === 404)
  return (
    <StoreLayout>
        <div className="mx-auto max-w-[1240px] px-5 py-16 text-center">
          <h1 className="text-2xl font-medium">This store isn’t available</h1>
          <p className="mt-2 text-sm text-neutral-600">It may have closed or the link may be wrong.</p>
          <Link to="/search" className="mt-6 inline-flex h-10 items-center rounded-sm bg-market-amber px-5 text-sm font-medium hover:bg-market-amberDark">Browse products</Link>
        </div>
      </StoreLayout>);

  const mine = s?.deliveryRates.find((r) => r.state === shopperState);
  const since = s?.since ? new Date(s.since).toLocaleDateString('en-NG', { month: 'long', year: 'numeric' }) : null;

  return (
    <StoreLayout>
      <div className="mx-auto max-w-[1240px] px-5 py-8">
        {!s ?
        <p className="py-16 text-center text-sm text-neutral-600" aria-busy="true">{res.error ? res.error.message : 'Loading store…'}</p> :

        <>
            <section className="rounded border border-neutral-200 p-5 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex min-w-0 items-start gap-4">
                  <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded bg-market-amber text-xl font-semibold text-market-ink" aria-hidden="true">{s.name.slice(0, 1).toUpperCase()}</span>
                  <div className="min-w-0">
                    <h1 className="text-2xl font-medium sm:text-3xl">{s.name}</h1>
                    <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-neutral-600">
                      {s.verified && <span className="inline-flex items-center gap-1"><BadgeCheckIcon className="h-4 w-4 text-market-amberDark" aria-hidden="true" />Verified seller</span>}
                      <span className="inline-flex items-center gap-1"><MapPinIcon className="h-4 w-4" aria-hidden="true" />{s.city}, {s.state}</span>
                      {since && <span>On WakaTrade since {since}</span>}
                    </p>
                    {s.rating ?
                  <p className="mt-1 flex items-center gap-1.5 text-sm"><Stars value={s.rating.average} /> {s.rating.average.toFixed(1)} <span className="text-neutral-500">({s.rating.count} {s.rating.count === 1 ? 'review' : 'reviews'})</span></p> :
                  <p className="mt-1 text-sm text-neutral-500">No reviews yet</p>}
                    {s.sells && <p className="mt-2 text-sm text-neutral-700">Sells: {s.sells}</p>}
                  </div>
                </div>
                <a href={whatsappShare(`${s.name} on WakaTrade:`, window.location.href)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-sm font-medium text-[#128C4B] hover:underline">
                  <MessageCircleIcon className="h-4 w-4" aria-hidden="true" /> Share on WhatsApp
                </a>
              </div>

              <div className="mt-5 grid gap-3 border-t border-neutral-100 pt-4 text-sm text-neutral-700 sm:grid-cols-2">
                <div className="flex gap-2.5">
                  <TruckIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <div>
                    {s.deliveryRates.length === 0 ?
                  <p>Doesn’t deliver; pickup only.</p> :
                  shopperState && mine ?
                  <p>Delivers to {shopperState}: <span className="font-medium">{mine.feeKobo ? formatNaira(naira(mine.feeKobo)) : 'free'}</span> · {mine.etaText}</p> :
                  shopperState ?
                  <p className="text-amber-800">Doesn’t deliver to {shopperState}.</p> :
                  <p>Delivers to {s.deliveryRates.length} {s.deliveryRates.length === 1 ? 'state' : 'states'}.</p>
                  }
                    {s.deliveryRates.length > 0 &&
                  <button type="button" onClick={() => setShowStates((v) => !v)} aria-expanded={showStates} className="mt-0.5 text-xs underline underline-offset-2">{showStates ? 'Hide' : 'See'} all delivery fees</button>
                  }
                    {showStates &&
                  <ul className="mt-2 grid grid-cols-1 gap-x-6 gap-y-1 text-xs sm:grid-cols-2">
                        {s.deliveryRates.map((r) =>
                    <li key={r.state} className={`flex justify-between gap-3 ${r.state === shopperState ? 'font-semibold text-market-ink' : ''}`}>
                            <span>{r.state}</span><span className="tabular-nums">{r.feeKobo ? formatNaira(naira(r.feeKobo)) : 'Free'} · {r.etaText}</span>
                          </li>
                    )}
                      </ul>
                  }
                  </div>
                </div>
                {s.pickupAddress &&
              <p className="flex gap-2.5"><StoreIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />Free pickup from {s.pickupAddress}.</p>
              }
              </div>
              {offers.map((o) =>
            <p key={o.name} className="mt-3 flex items-start gap-1.5 rounded-sm bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
                  <TagIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /><span><span className="font-medium">{o.label}</span>, applied at checkout.</span>
                </p>
            )}
            </section>

            <div className="mt-8 flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-xl font-medium">{s.listings} {s.listings === 1 ? 'product' : 'products'}</h2>
              <label className="flex items-center gap-2 text-sm">
                Sort
                <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} className="h-9 rounded-sm border border-neutral-300 bg-white px-2 text-sm">
                  <option value="popular">Most popular</option>
                  <option value="newest">Newest</option>
                  <option value="price-asc">Price: low to high</option>
                  <option value="price-desc">Price: high to low</option>
                </select>
              </label>
            </div>
            {error && <p role="alert" className="mt-4 text-sm text-red-700">{error}</p>}
            <ul className="mt-4 grid grid-cols-2 gap-x-5 gap-y-8 sm:grid-cols-3 lg:grid-cols-4">
              {items.map(fromSummary).map((p) => <li key={p.id}><ProductTile product={p} /></li>)}
            </ul>
            {!loading && items.length === 0 && !error && <p className="py-10 text-center text-sm text-neutral-600">No products listed yet.</p>}
            {items.length < total &&
          <div className="mt-8 text-center">
                <button type="button" disabled={loading} onClick={() => setPage((p) => p + 1)} className="h-11 rounded-sm border border-market-ink px-6 text-sm font-medium hover:bg-neutral-50 disabled:opacity-50">
                  {loading ? 'Loading…' : `Show more (${total - items.length} left)`}
                </button>
              </div>
          }
          </>
        }
      </div>
    </StoreLayout>);

}
