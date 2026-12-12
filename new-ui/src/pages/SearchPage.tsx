import { Link, useSearchParams } from 'react-router-dom';
import { ChevronDownIcon, SearchXIcon } from 'lucide-react';
import { fromSummary, storefrontCategories, type ApiPage, type ApiSummary } from '../data/catalogue';
import { LoadProblem, TileSkeletons } from '../components/storefront/LoadState';
import { ProductTile } from '../components/storefront/ProductTile';
import { StoreLayout } from '../components/storefront/StoreLayout';
import { useApi } from '../hooks/useApi';

type Sort = 'popular' | 'price-asc' | 'price-desc';

export function SearchPage() {
  const [params, setParams] = useSearchParams();
  const q = (params.get('q') ?? '').trim();
  const category = params.get('category') ?? '';
  const sort = (params.get('sort') as Sort) || 'popular';

  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);else
    next.delete(key);
    setParams(next);
  };

  // Search, filtering and ordering happen on the server (in-stock listings first, PRD §6.3).
  const categories = useApi<{slug: string;name: string;}[]>('/categories');
  const slug = categories.data?.find((c) => c.name === category)?.slug;
  const query = new URLSearchParams({ pageSize: '48', sort });
  if (q) query.set('q', q);
  if (slug) query.set('category', slug);
  const ready = !category || !!categories.data;
  const res = useApi<ApiPage<ApiSummary>>(ready ? `/products?${query.toString()}` : null);
  const results = (res.data?.items ?? []).map(fromSummary);
  const total = res.data?.total ?? 0;

  const heading = q ? `Results for “${q}”` : category || 'All products';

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
              {res.data ? `${total} ${total === 1 ? 'product' : 'products'}` : 'Searching…'}
              {q && category ? ` in ${category}` : ''}
            </p>
          </div>
          <label className="flex items-center gap-2 text-sm text-neutral-600">
            Sort by
            <span className="relative">
              <select
                value={sort}
                onChange={(e) => setParam('sort', e.target.value === 'popular' ? '' : e.target.value)}
                className="h-10 appearance-none rounded border border-neutral-200 bg-white pl-3 pr-8 text-sm text-market-ink focus:border-market-amberDark focus:outline-none">

                <option value="popular">Most popular</option>
                <option value="price-asc">Price: low to high</option>
                <option value="price-desc">Price: high to low</option>
              </select>
              <ChevronDownIcon className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2" aria-hidden="true" />
            </span>
          </label>
        </div>

        <div className="no-scrollbar -mx-5 mt-5 overflow-x-auto px-5">
          <ul className="flex w-max gap-2" aria-label="Categories">
            {['', ...storefrontCategories].map((c) => {
              const active = c === category;
              return (
                <li key={c || 'all'}>
                  <button
                    type="button"
                    aria-pressed={active}
                    onClick={() => setParam('category', c)}
                    className={`h-9 whitespace-nowrap rounded-full border px-4 text-sm transition-colors ${
                    active ? 'border-market-ink bg-market-ink text-white' : 'border-neutral-200 text-market-ink hover:border-neutral-400'}`
                    }>

                    {c || 'All'}
                  </button>
                </li>);

            })}
          </ul>
        </div>

        {res.error ?
        <LoadProblem error={res.error} onRetry={res.reload} /> :
        !res.data ?
        <TileSkeletons count={8} /> :
        results.length > 0 ?
        <ul className="mt-8 grid grid-cols-2 gap-x-5 gap-y-8 sm:grid-cols-3 lg:grid-cols-4">
            {results.map((p) =>
          <li key={p.id}>
                <ProductTile product={p} />
              </li>
          )}
          </ul> :

        <div className="mt-10 flex flex-col items-center rounded bg-market-paper px-6 py-16 text-center">
            <SearchXIcon className="h-10 w-10 text-neutral-500" aria-hidden="true" />
            <h2 className="mt-4 text-lg font-medium">No products found</h2>
            <p className="mt-1 max-w-sm text-sm text-neutral-600">Check the spelling, try fewer words, or browse all products.</p>
            <Link to="/search" className="mt-5 inline-flex h-10 items-center rounded-sm bg-market-amber px-5 text-sm font-medium hover:bg-market-amberDark">
              See all products
            </Link>
          </div>
        }
      </div>
    </StoreLayout>);

}
