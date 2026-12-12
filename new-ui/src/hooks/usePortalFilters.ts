import { useMemo, useState } from 'react';
import { portalProducts, priceRanges } from '../data/portalProducts';
import { formatNaira } from '../lib/format';

export type SortKey = 'ratings' | 'price-asc' | 'price-desc' | 'sold';
type ListKey = 'categories' | 'prices' | 'colors' | 'shipping';

export type Filters = {
  categories: string[];
  prices: string[];
  min: string;
  max: string;
  colors: string[];
  rating: number | null;
  shipping: string[];
};

export type FilterChip = {id: string;label: string;onRemove: () => void;};

const defaultFilters: Filters = {
  categories: ['Electronics'],
  prices: [],
  min: '',
  max: '',
  colors: ['Black'],
  rating: null,
  shipping: ['Regular']
};

const emptyFilters: Filters = {
  categories: [],
  prices: [],
  min: '',
  max: '',
  colors: [],
  rating: null,
  shipping: []
};

export function usePortalFilters() {
  const [filters, setFilters] = useState<Filters>(defaultFilters);
  const [sort, setSort] = useState<SortKey>('ratings');
  const [query, setQuery] = useState('');

  const toggle = (key: ListKey, value: string) =>
  setFilters((f) => ({
    ...f,
    [key]: f[key].includes(value) ? f[key].filter((v) => v !== value) : [...f[key], value]
  }));

  const setRating = (rating: number) =>
  setFilters((f) => ({ ...f, rating: f.rating === rating ? null : rating }));

  const setRange = (field: 'min' | 'max', value: string) =>
  setFilters((f) => ({ ...f, [field]: value.replace(/[^0-9]/g, '') }));

  const clearAll = () => setFilters(emptyFilters);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const min = filters.min ? Number(filters.min) : null;
    const max = filters.max ? Number(filters.max) : null;
    const ranges = priceRanges.filter((r) => filters.prices.includes(r.id));

    const list = portalProducts.filter((p) => {
      if (q && !p.name.toLowerCase().includes(q)) return false;
      if (filters.categories.length && !filters.categories.includes(p.category)) return false;
      if (ranges.length && !ranges.some((r) => p.price >= r.min && p.price < r.max)) return false;
      if (min !== null && p.price < min) return false;
      if (max !== null && p.price > max) return false;
      if (filters.colors.length && !filters.colors.includes(p.color)) return false;
      if (filters.rating !== null && p.rating < filters.rating) return false;
      if (filters.shipping.length && !filters.shipping.includes(p.shipping)) return false;
      return true;
    });

    return [...list].sort((a, b) => {
      if (sort === 'price-asc') return a.price - b.price;
      if (sort === 'price-desc') return b.price - a.price;
      if (sort === 'sold') return b.sold - a.sold;
      return b.rating - a.rating || b.sold - a.sold;
    });
  }, [filters, sort, query]);

  const chips: FilterChip[] = useMemo(() => {
    const list: FilterChip[] = [];
    filters.categories.forEach((c) =>
    list.push({ id: `cat-${c}`, label: `Category: ${c}`, onRemove: () => toggle('categories', c) })
    );
    filters.prices.forEach((id) => {
      const range = priceRanges.find((r) => r.id === id);
      list.push({ id: `price-${id}`, label: `Price: ${range?.label ?? id}`, onRemove: () => toggle('prices', id) });
    });
    if (filters.min) list.push({ id: 'min', label: `Min: ${formatNaira(Number(filters.min))}`, onRemove: () => setRange('min', '') });
    if (filters.max) list.push({ id: 'max', label: `Max: ${formatNaira(Number(filters.max))}`, onRemove: () => setRange('max', '') });
    filters.shipping.forEach((s) =>
    list.push({ id: `ship-${s}`, label: `Shipping: ${s}`, onRemove: () => toggle('shipping', s) })
    );
    filters.colors.forEach((c) =>
    list.push({ id: `color-${c}`, label: `Color: ${c}`, onRemove: () => toggle('colors', c) })
    );
    if (filters.rating !== null) {
      const r = filters.rating;
      list.push({ id: 'rating', label: `Rating: ${r === 5 ? '5' : `${r}+`}★`, onRemove: () => setRating(r) });
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters]);

  return { filters, toggle, setRating, setRange, clearAll, chips, results, sort, setSort, query, setQuery };
}