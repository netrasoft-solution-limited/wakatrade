import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ChevronDownIcon, SearchXIcon, SlidersHorizontalIcon, XIcon } from 'lucide-react';
import { fromSummary, nigerianStates, storefrontCategories, type ApiPage, type ApiSummary } from '../data/catalogue';
import { LoadProblem, TileSkeletons } from '../components/storefront/LoadState';
import { ProductTile } from '../components/storefront/ProductTile';
import { StoreLayout } from '../components/storefront/StoreLayout';
import { useApi } from '../hooks/useApi';
import { useShopperState } from '../hooks/useShopperState';
import { api, ApiError } from '../lib/api';

type Sort = 'popular' | 'newest' | 'price-asc' | 'price-desc';
const PAGE = 48;
const field = 'h-10 rounded border border-neutral-200 bg-white px-3 text-sm text-market-ink focus:border-market-amberDark focus:outline-none';

/**
 * Search and browse. Search, filters and ordering run on the server (in-stock
 * listings first, PRD §6.3); everything is in the address so results can be shared.
 */
export function SearchPage() {
  const [params, setParams] = useSearchParams();
  const q = (params.get('q') ?? '').trim();
  const category = params.get('category') ?? '';
  const sort = (params.get('sort') as Sort) || 'popular';
  const min = params.get('min') ?? '';
  const max = params.get('max') ?? '';
  const inStock = params.get('stock') === '1';
  const deliversTo = params.get('to') ?? '';
  const [shopperState, setShopperState] = useShopperState();
  const [showFilters, setShowFilters] = useState(false);
  const [minText, setMinText] = useState(min);
  const [maxText, setMaxText] = useState(max);
  useEffect(() => {setMinText(min);setMaxText(max);}, [min, max]);

  const set = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) v ? next.set(k, v) : next.delete(k);
    setParams(next);
  };

  // Categories come from the server, so new ones appear without a release.
  const categories = useApi<{slug: string;name: string;}[]>('/categories');
  const names = categories.data?.map((c) => c.name) ?? storefrontCategories;
  const slug = categories.data?.find((c) => c.name === category)?.slug;
  const ready = !category || !!categories.data;

  const query = new URLSearchParams({ pageSize: String(PAGE), sort });
  if (q) query.set('q', q);
  if (slug) query.set('category', slug);
  if (min && Number(min) > 0) query.set('minPriceKobo', String(Math.round(Number(min) * 100)));
  if (max && Number(max) > 0) query.set('maxPriceKobo', String(Math.round(Number(max) * 100)));
  if (inStock) query.set('inStock', 'true');
  if (deliversTo) query.set('deliversTo', deliversTo);
  const key = query.toString();

  const [items, setItems] = useState<ApiSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [retry, setRetry] = useState(0);

  // New filters start again from the first page.
  useEffect(() => {setPage(1);setLoaded(false);}, [key]);
  useEffect(() => {
    if (!ready) return;
    let live = true;
    setLoading(true);
    setError(null);
    api<ApiPage<ApiSummary>>(`/products?${key}&page=${page}`).
    then((r) => {
      if (!live) return;
      setItems((prev) => page === 1 ? r.items : [...prev, ...r.items]);
      setTotal(r.total);
      setLoaded(true);
    }).
    catch((e: unknown) => live && setError(e instanceof ApiError ? e : new ApiError(0, undefined, String(e), {}))).
    finally(() => live && setLoading(false));
    return () => {live = false;};
  }, [key, page, ready, retry]);

  const results = items.map(fromSummary);
  const heading = q ? `Results for “${q}”` : category || 'All products';
  const active = [
  min && `From ₦${Number(min).toLocaleString('en-NG')}`,
  max && `Up to ₦${Number(max).toLocaleString('en-NG')}`,
  inStock && 'In stock',
  deliversTo && `Delivers to ${deliversTo}`].
  filter(Boolean) as string[];

  return (
    <StoreLayout>
      <div className="mx-auto max-w-[1240px] px-5 py-8">
        <nav aria-label="Breadcrumb" className="text-xs text-neutral-500">
          <Link to="/" className="hover:text-market-ink">Home</Link>
          <span aria-hidden="true"> / </span>
          <span aria-current="page">{heading}</span>
        </nav>
        <div className="mt-3 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-3xl font-medium">{heading}</h1>
            <p className="mt-1 text-sm text-neutral-600" aria-live="polite">
              {loaded ? `${total} ${total === 1 ? 'product' : 'products'}` : 'Searching…'}
              {q && category ? ` in ${category}` : ''}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => setShowFilters((v) => !v)} aria-expanded={showFilters} aria-controls="search-filters" className="inline-flex h-10 items-center gap-2 rounded border border-neutral-200 px-3 text-sm hover:border-neutral-400">
              <SlidersHorizontalIcon className="h-4 w-4" aria-hidden="true" /> Filters{active.length ? ` (${active.length})` : ''}
            </button>
            <label className="flex items-center gap-2 text-sm text-neutral-600">
              <span className="sr-only sm:not-sr-only">Sort by</span>
              <span className="relative">
                <select value={sort} onChange={(e) => set({ sort: e.target.value === 'popular' ? '' : e.target.value })} className={`${field} appearance-none pr-8`}>
                  <option value="popular">Most popular</option>
                  <option value="newest">Newest</option>
                  <option value="price-asc">Price: low to high</option>
                  <option value="price-desc">Price: high to low</option>
                </select>
                <ChevronDownIcon className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2" aria-hidden="true" />
              </span>
            </label>
          </div>
        </div>

        {showFilters &&
        <form id="search-filters" className="mt-4 grid gap-4 rounded border border-neutral-200 p-4 sm:grid-cols-2 lg:grid-cols-4" onSubmit={(e) => {e.preventDefault();set({ min: minText.trim(), max: maxText.trim() });}}>
            <fieldset>
              <legend className="text-sm font-medium">Price (₦)</legend>
              <div className="mt-1.5 flex items-center gap-2">
                <label htmlFor="f-min" className="sr-only">Lowest price</label>
                <input id="f-min" inputMode="numeric" placeholder="Min" value={minText} onChange={(e) => setMinText(e.target.value.replace(/\D/g, ''))} className={`${field} w-full`} />
                <span aria-hidden="true">–</span>
                <label htmlFor="f-max" className="sr-only">Highest price</label>
                <input id="f-max" inputMode="numeric" placeholder="Max" value={maxText} onChange={(e) => setMaxText(e.target.value.replace(/\D/g, ''))} className={`${field} w-full`} />
              </div>
              <button type="submit" className="mt-2 text-sm font-medium underline underline-offset-2">Apply price</button>
            </fieldset>
            <div>
              <label htmlFor="f-to" className="text-sm font-medium">Delivers to</label>
              <select id="f-to" value={deliversTo} onChange={(e) => {set({ to: e.target.value });if (e.target.value) setShopperState(e.target.value);}} className={`${field} mt-1.5 w-full`}>
                <option value="">Any state</option>
                {nigerianStates.map((s) => <option key={s}>{s}</option>)}
              </select>
              {!deliversTo && shopperState && <button type="button" onClick={() => set({ to: shopperState })} className="mt-2 text-sm font-medium underline underline-offset-2">Only stores that deliver to {shopperState}</button>}
            </div>
            <label className="flex items-center gap-2 self-center text-sm">
              <input type="checkbox" checked={inStock} onChange={(e) => set({ stock: e.target.checked ? '1' : '' })} className="h-4 w-4 accent-market-ink" />
              In stock only
            </label>
          </form>
        }

        {active.length > 0 &&
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
            {active.map((a) => <span key={a} className="rounded-full bg-market-paper px-3 py-1">{a}</span>)}
            <button type="button" onClick={() => set({ min: '', max: '', stock: '', to: '' })} className="inline-flex items-center gap-1 text-neutral-600 underline underline-offset-2"><XIcon className="h-3.5 w-3.5" aria-hidden="true" />Clear filters</button>
          </div>
        }

        <div className="no-scrollbar -mx-5 mt-5 overflow-x-auto px-5">
          <ul className="flex w-max gap-2" aria-label="Categories">
            {['', ...names].map((c) => {
              const on = c === category;
              return (
                <li key={c || 'all'}>
                  <button type="button" aria-pressed={on} onClick={() => set({ category: c })} className={`h-9 whitespace-nowrap rounded-full border px-4 text-sm transition-colors ${on ? 'border-market-ink bg-market-ink text-white' : 'border-neutral-200 text-market-ink hover:border-neutral-400'}`}>
                    {c || 'All'}
                  </button>
                </li>);

            })}
          </ul>
        </div>

        {error && !items.length ?
        <LoadProblem error={error} onRetry={() => setRetry((n) => n + 1)} /> :
        !loaded ?
        <TileSkeletons count={8} /> :
        results.length > 0 ?
        <>
            <ul className="mt-8 grid grid-cols-2 gap-x-5 gap-y-8 sm:grid-cols-3 lg:grid-cols-4">
              {results.map((p) => <li key={p.id}><ProductTile product={p} /></li>)}
            </ul>
            {items.length < total &&
          <div className="mt-10 text-center">
                <button type="button" disabled={loading} onClick={() => setPage((p) => p + 1)} className="h-11 rounded-sm border border-market-ink px-6 text-sm font-medium hover:bg-neutral-50 disabled:opacity-50">
                  {loading ? 'Loading…' : `Show more (${total - items.length} left)`}
                </button>
              </div>
          }
          </> :

        <div className="mt-10 flex flex-col items-center rounded bg-market-paper px-6 py-16 text-center">
            <SearchXIcon className="h-10 w-10 text-neutral-500" aria-hidden="true" />
            <h2 className="mt-4 text-lg font-medium">No products found</h2>
            <p className="mt-1 max-w-sm text-sm text-neutral-600">{active.length ? 'Try removing a filter.' : 'Check the spelling, try fewer words, or browse all products.'}</p>
            {active.length ?
          <button type="button" onClick={() => set({ min: '', max: '', stock: '', to: '' })} className="mt-5 inline-flex h-10 items-center rounded-sm bg-market-amber px-5 text-sm font-medium hover:bg-market-amberDark">Clear filters</button> :
          <Link to="/search" className="mt-5 inline-flex h-10 items-center rounded-sm bg-market-amber px-5 text-sm font-medium hover:bg-market-amberDark">See all products</Link>}
          </div>
        }
      </div>
    </StoreLayout>);

}
