import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { CheckCircle2Icon, ChevronDownIcon, PackageSearchIcon, PlusIcon, SlidersHorizontalIcon, XIcon } from 'lucide-react';
import type { ListNotice } from './MerchantProductEditor';
import { PortalSidebar } from '../components/portal/PortalSidebar';
import { PortalHeader } from '../components/portal/PortalHeader';
import { ProductFilters } from '../components/merchant/ProductFilters';
import { ProductTable } from '../components/merchant/ProductTable';
import { statusLabels } from '../components/merchant/Badges';
import { useMerchantStore } from '../state/MerchantProductsStore';
import { useMerchantProducts, type MerchantSortKey, type StatusTab } from '../hooks/useMerchantProducts';

const tabs: StatusTab[] = ['all', 'published', 'pending_review', 'draft', 'rejected', 'archived'];

const sortLabels: Record<MerchantSortKey, string> = {
  updated: 'Recently updated',
  name: 'Name (A–Z)',
  'price-asc': 'Price: Low to High',
  'price-desc': 'Price: High to Low',
  stock: 'Stock: Lowest first',
  sold: 'Best selling'
};

export function MerchantProducts() {
  const m = useMerchantProducts();
  const store = useMerchantStore();
  const [showFilters, setShowFilters] = useState(false);
  const location = useLocation();
  const [notice, setNotice] = useState((location.state as ListNotice | null)?.notice ?? '');

  const panel =
  <ProductFilters filters={m.filters} activeCount={m.activeFilterCount} onToggle={m.toggle} onClear={m.clearFilters} />;


  return (
    <div className="flex min-h-screen w-full bg-canvas font-sans text-ink">
      <PortalSidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <PortalHeader query={m.query} onQueryChange={m.setQuery} searchPlaceholder="Search by name or SKU..." />

        <main className="flex flex-1 gap-6 p-4 sm:p-6">
          <aside className="hidden w-[280px] shrink-0 2xl:block" aria-label="Product filters">
            {panel}
          </aside>

          <section className="min-w-0 flex-1" aria-labelledby="products-heading">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h1 id="products-heading" className="text-2xl font-semibold tracking-tight">Products</h1>
                <p className="mt-1 text-sm text-neutral-600">
                  Manage your listings, stock and review status. New and edited listings are checked by WakaTrade before they go live.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Link
                  to="/merchant/products/new"
                  className="flex h-9 items-center gap-1.5 rounded-full bg-brand-dark px-4 text-xs font-medium text-white hover:bg-brand focus:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2">

                  <PlusIcon className="h-3.5 w-3.5" aria-hidden="true" />
                  Add product
                </Link>
                <button
                  type="button"
                  onClick={() => setShowFilters((s) => !s)}
                  aria-expanded={showFilters}
                  className="flex h-9 items-center gap-1.5 rounded-full border border-line bg-white px-3 text-xs font-medium 2xl:hidden">

                  <SlidersHorizontalIcon className="h-3.5 w-3.5" aria-hidden="true" />
                  Filters{m.activeFilterCount ? ` (${m.activeFilterCount})` : ''}
                </button>
                <label className="flex items-center gap-2 text-xs text-neutral-600">
                  Sort by:
                  <span className="relative">
                    <select
                      value={m.sort}
                      onChange={(e) => m.setSort(e.target.value as MerchantSortKey)}
                      className="h-9 appearance-none rounded-full border border-line bg-white pl-3 pr-8 text-xs font-medium text-ink focus:border-brand focus:outline-none">

                      {(Object.keys(sortLabels) as MerchantSortKey[]).map((k) =>
                      <option key={k} value={k}>{sortLabels[k]}</option>
                      )}
                    </select>
                    <ChevronDownIcon className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink" aria-hidden="true" />
                  </span>
                </label>
              </div>
            </div>

            <div aria-live="polite">
              {store.loadError &&
              <p role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{store.loadError.message}</p>
              }
              {store.actionError &&
              <p role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{store.actionError}</p>
              }
              {store.loading && <p className="mt-4 text-sm text-neutral-600" aria-busy="true">Loading your listings…</p>}
              {store.partial &&
              <p role="status" className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">Your store has more listings than this page can show at once, so some are missing here. Contact WakaTrade support and we’ll help.</p>
              }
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

            <nav aria-label="Filter by status" className="no-scrollbar -mx-4 mt-5 overflow-x-auto px-4 sm:mx-0 sm:px-0">
              <ul className="flex w-max gap-1 rounded-xl border border-line bg-white p-1">
                {tabs.map((t) => {
                  const active = m.tab === t;
                  return (
                    <li key={t}>
                      <button
                        type="button"
                        onClick={() => m.setTab(t)}
                        aria-pressed={active}
                        className={`flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-xs font-medium transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
                        active ? 'bg-brand-soft text-brand-dark' : 'text-neutral-600 hover:bg-canvas hover:text-ink'}`
                        }>

                        {t === 'all' ? 'All' : statusLabels[t]}
                        <span className={`rounded-full px-1.5 text-[11px] tabular-nums ${active ? 'bg-white text-brand-dark' : 'bg-canvas text-neutral-600'}`}>
                          {m.counts[t]}
                        </span>
                      </button>
                    </li>);

                })}
              </ul>
            </nav>

            {showFilters && <div className="mt-4 2xl:hidden">{panel}</div>}

            <p className="mt-4 text-sm text-neutral-600" aria-live="polite">
              Showing {m.results.length} {m.results.length === 1 ? 'product' : 'products'}
            </p>

            <div className="mt-3">
              {store.loading ? null : store.products.length === 0 && !store.loadError ?
              <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-neutral-300 bg-white px-6 py-20 text-center">
                  <PackageSearchIcon className="h-10 w-10 text-muted" aria-hidden="true" />
                  <h2 className="mt-4 text-base font-semibold">Add your first product</h2>
                  <p className="mt-1 max-w-sm text-sm text-neutral-600">
                    Add photos, a price and stock. WakaTrade checks each new listing before customers see it.
                  </p>
                  <Link to="/merchant/products/new" className="mt-5 inline-flex h-9 items-center rounded-lg bg-brand-dark px-4 text-sm font-medium text-white hover:bg-brand">
                    Add product
                  </Link>
                </div> :
              m.results.length > 0 ?
              <ProductTable products={m.results} onSubmit={m.submitForReview} onArchive={m.archive} onRestore={m.restore} /> :

              <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-neutral-300 bg-white px-6 py-20 text-center">
                  <PackageSearchIcon className="h-10 w-10 text-muted" aria-hidden="true" />
                  <h2 className="mt-4 text-base font-semibold">No products here</h2>
                  <p className="mt-1 max-w-sm text-sm text-neutral-600">
                    Try another status tab, or clear your search and filters.
                  </p>
                  <button
                  type="button"
                  onClick={() => {
                    m.clearFilters();
                    m.setQuery('');
                  }}
                  className="mt-5 h-9 rounded-lg bg-brand-dark px-4 text-sm font-medium text-white hover:bg-brand">

                    Clear search and filters
                  </button>
                </div>
              }
            </div>
          </section>
        </main>
      </div>
    </div>);

}
