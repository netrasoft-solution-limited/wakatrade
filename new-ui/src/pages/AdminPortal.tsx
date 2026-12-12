import { useState } from 'react';
import { ChevronDownIcon, MoreHorizontalIcon, PackageSearchIcon, SlidersHorizontalIcon } from 'lucide-react';
import { PortalSidebar } from '../components/portal/PortalSidebar';
import { PortalHeader } from '../components/portal/PortalHeader';
import { FilterPanel } from '../components/portal/FilterPanel';
import { ProductCard } from '../components/portal/ProductCard';
import { usePortalFilters, type SortKey } from '../hooks/usePortalFilters';

const sortLabels: Record<SortKey, string> = {
  ratings: 'Ratings',
  'price-asc': 'Price: Low to High',
  'price-desc': 'Price: High to Low',
  sold: 'Best Selling'
};

export function AdminPortal() {
  const f = usePortalFilters();
  const [cartCount, setCartCount] = useState(0);
  const [showFilters, setShowFilters] = useState(false);

  const scope = f.filters.categories.length === 1 ? f.filters.categories[0] : 'All Categories';

  const panel =
  <FilterPanel
    filters={f.filters}
    chips={f.chips}
    onToggle={f.toggle}
    onRating={f.setRating}
    onRange={f.setRange}
    onClearAll={f.clearAll} />;



  return (
    <div className="flex min-h-screen w-full bg-canvas font-sans text-ink">
      <PortalSidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <PortalHeader query={f.query} onQueryChange={f.setQuery} cartCount={cartCount} />

        <main className="flex flex-1 gap-6 p-4 sm:p-6">
          <aside className="hidden w-[300px] shrink-0 lg:block" aria-label="Product filters">
            {panel}
          </aside>

          <section className="min-w-0 flex-1" aria-labelledby="products-heading">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <h1 id="products-heading" className="text-2xl font-semibold tracking-tight">Products</h1>
                  <button type="button" aria-label="More actions" className="rounded p-1 text-ink hover:bg-white">
                    <MoreHorizontalIcon className="h-5 w-5" />
                  </button>
                </div>
                <p className="mt-1 text-sm text-muted" aria-live="polite">
                  Showing {f.results.length.toLocaleString()} Products for{' '}
                  <span className="font-semibold text-brand">“{scope}”</span>
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowFilters((s) => !s)}
                  aria-expanded={showFilters}
                  className="flex h-9 items-center gap-1.5 rounded-full border border-line bg-white px-3 text-xs font-medium lg:hidden">
                  
                  <SlidersHorizontalIcon className="h-3.5 w-3.5" aria-hidden="true" />
                  Filters{f.chips.length ? ` (${f.chips.length})` : ''}
                </button>
                <label className="flex items-center gap-2 text-xs text-muted">
                  Sort by:
                  <span className="relative">
                    <select
                      value={f.sort}
                      onChange={(e) => f.setSort(e.target.value as SortKey)}
                      className="h-9 appearance-none rounded-full border border-line bg-white pl-3 pr-8 text-xs font-medium text-ink focus:border-brand focus:outline-none">
                      
                      {(Object.keys(sortLabels) as SortKey[]).map((k) =>
                      <option key={k} value={k}>{sortLabels[k]}</option>
                      )}
                    </select>
                    <ChevronDownIcon className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink" aria-hidden="true" />
                  </span>
                </label>
              </div>
            </div>

            {showFilters && <div className="mt-4 lg:hidden">{panel}</div>}

            {f.results.length > 0 ?
            <div className="mt-5 grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                {f.results.map((p) =>
              <ProductCard key={p.id} product={p} onAddToCart={() => setCartCount((c) => c + 1)} />
              )}
              </div> :

            <div className="mt-5 flex flex-col items-center justify-center rounded-2xl border border-dashed border-neutral-300 bg-white px-6 py-20 text-center">
                <PackageSearchIcon className="h-10 w-10 text-muted" aria-hidden="true" />
                <h2 className="mt-4 text-base font-semibold">No products match these filters</h2>
                <p className="mt-1 max-w-sm text-sm text-muted">Try removing a filter or widening the price range to see more of your catalog.</p>
                <button
                type="button"
                onClick={() => {
                  f.clearAll();
                  f.setQuery('');
                }}
                className="mt-5 h-9 rounded-lg bg-brand px-4 text-sm font-medium text-white hover:bg-brand-dark">
                
                  Clear all filters
                </button>
              </div>
            }
          </section>
        </main>
      </div>
    </div>);

}