import { useMemo, useState } from 'react';
import {
  merchantPriceRanges,
  productPrice,
  productStock,
  type MerchantProduct,
  type ProductStatus,
  type StockLevel } from
'../data/merchantProducts';
import { useMerchantStore } from '../state/MerchantProductsStore';

export type StatusTab = 'all' | ProductStatus;
export type MerchantSortKey = 'updated' | 'name' | 'price-asc' | 'price-desc' | 'stock' | 'sold';
export type MerchantFilterKey = 'categories' | 'stock' | 'prices';

export type MerchantFilters = {
  categories: string[];
  stock: StockLevel[];
  prices: string[];
};

const emptyFilters: MerchantFilters = { categories: [], stock: [], prices: [] };

export function stockLevel(p: MerchantProduct): StockLevel {
  const stock = productStock(p);
  if (stock <= 0) return 'out';
  if (stock <= p.lowStockAt) return 'low';
  return 'in';
}

/** List view state (tab, filters, search, sort) over the shared merchant store. */
export function useMerchantProducts() {
  const { products, setStatus } = useMerchantStore();
  const [tab, setTab] = useState<StatusTab>('all');
  const [filters, setFilters] = useState<MerchantFilters>(emptyFilters);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<MerchantSortKey>('updated');

  const toggle = (key: MerchantFilterKey, value: string) =>
  setFilters((f) => {
    const list = f[key] as string[];
    return { ...f, [key]: list.includes(value) ? list.filter((v) => v !== value) : [...list, value] };
  });

  const clearFilters = () => setFilters(emptyFilters);

  const activeFilterCount = filters.categories.length + filters.stock.length + filters.prices.length;

  // "All" leaves out archived listings, as most seller tools do.
  const counts = useMemo(() => {
    const c: Record<StatusTab, number> = { all: 0, draft: 0, pending_review: 0, published: 0, rejected: 0, archived: 0 };
    for (const p of products) {
      c[p.status] += 1;
      // Published listings with edits awaiting review also count as in review.
      if (p.status === 'published' && p.pendingRevision) c.pending_review += 1;
      if (p.status !== 'archived') c.all += 1;
    }
    return c;
  }, [products]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const ranges = merchantPriceRanges.filter((r) => filters.prices.includes(r.id));

    const list = products.filter((p) => {
      if (tab === 'all' ? p.status === 'archived' : !(p.status === tab || tab === 'pending_review' && p.pendingRevision)) return false;
      if (q && !p.name.toLowerCase().includes(q) && !p.variants.some((v) => v.sku.toLowerCase().includes(q))) return false;
      if (filters.categories.length && !filters.categories.includes(p.category)) return false;
      if (filters.stock.length && !filters.stock.includes(stockLevel(p))) return false;
      if (ranges.length && !ranges.some((r) => productPrice(p) >= r.min && productPrice(p) < r.max)) return false;
      return true;
    });

    return [...list].sort((a, b) => {
      switch (sort) {
        case 'name':return a.name.localeCompare(b.name);
        case 'price-asc':return productPrice(a) - productPrice(b);
        case 'price-desc':return productPrice(b) - productPrice(a);
        case 'stock':return productStock(a) - productStock(b);
        case 'sold':return b.sold - a.sold;
        default:return b.updatedAt.localeCompare(a.updatedAt);
      }
    });
  }, [products, tab, filters, query, sort]);

  return {
    results,
    counts,
    tab,
    setTab,
    filters,
    toggle,
    clearFilters,
    activeFilterCount,
    query,
    setQuery,
    sort,
    setSort,
    submitForReview: (id: string) => setStatus(id, 'pending_review'),
    archive: (id: string) => setStatus(id, 'archived'),
    // Restored listings go back to draft and must be resubmitted.
    restore: (id: string) => setStatus(id, 'draft')
  };
}
