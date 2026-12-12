import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { MerchantProduct, ProductStatus } from '../data/merchantProducts';
import { api, ApiError, naira } from '../lib/api';

/* ---------- API shape (backend productView) ---------- */

type ApiVariant = {id: string;name: string;sku: string;priceKobo: number;stock: number;};

export type ApiListing = {
  id: string;
  status: 'DRAFT' | 'PENDING_REVIEW' | 'PUBLISHED' | 'REJECTED' | 'ARCHIVED';
  store: {slug: string;name: string;};
  name: string;
  description: string;
  category: {slug: string;name: string;} | null;
  images: string[];
  variants: ApiVariant[];
  totalStock: number;
  lowStockAt: number;
  stockLevel: 'in' | 'low' | 'out';
  soldCount: number;
  moderationNote: string | null;
  submittedAt: string | null;
  updatedAt: string;
  contentVersion: number;
  pendingRevision: {
    id: string;
    version: number;
    submittedAt: string;
    updatedAt: string;
    name: string;
    description: string;
    category: {slug: string;name: string;} | null;
    images: string[];
    variants: (Omit<ApiVariant, 'id'> & {id: string | null;})[];
  } | null;
  revisionRejection: {note: string;at: string;} | null;
};

/** Server listing → the Seller Centre's MerchantProduct shape (naira, lower-case status). */
export function fromListing(p: ApiListing): MerchantProduct {
  const r = p.pendingRevision;
  const newStock: Record<string, number> = {};
  return {
    id: p.id,
    name: p.name,
    description: p.description,
    category: p.category?.name ?? '',
    images: p.images,
    variants: p.variants.map((v) => ({ id: v.id, name: v.name, sku: v.sku, price: naira(v.priceKobo), stock: v.stock })),
    lowStockAt: p.lowStockAt,
    sold: p.soldCount,
    status: p.status.toLowerCase() as ProductStatus,
    updatedAt: p.updatedAt,
    moderationNote: p.moderationNote ?? undefined,
    pendingRevision: r ?
    {
      name: r.name,
      description: r.description,
      category: r.category?.name ?? '',
      images: r.images,
      // New variants have no id yet; give them a stable local one for the form.
      variants: r.variants.map((v, i) => {
        const id = v.id ?? `new-${i}`;
        if (!v.id) newStock[id] = v.stock;
        return { id, name: v.name, sku: v.sku, price: naira(v.priceKobo) };
      }),
      submittedAt: r.submittedAt,
      newVariantStock: newStock
    } :
    undefined,
    revisionRejection: p.revisionRejection ? { note: p.revisionRejection.note, at: p.revisionRejection.at } : undefined
  };
}

/** Body for POST/PUT /merchant/products (backend ProductInput). */
export type ProductInput = {
  name: string;
  description: string;
  category?: string;
  images: string[];
  variants: {id?: string;name: string;sku: string;priceKobo: number;stock: number;stockSeen?: number;}[];
  lowStockAt: number;
  submit?: boolean;
};

type Category = {slug: string;name: string;};

type Store = {
  products: MerchantProduct[];
  /** Raw server views by id, for values the form needs (live stock for stockSeen). */
  raw: Record<string, ApiListing>;
  categories: Category[];
  loading: boolean;
  /** Not every listing could be loaded (more than the browser list holds). */
  partial: boolean;
  loadError: ApiError | undefined;
  reload: () => Promise<void>;
  /** Last list action that failed (submit, archive, restore). */
  actionError: string;
  setStatus: (id: string, status: ProductStatus) => Promise<void>;
  /** Creates (no id) or saves a listing; rejects with ApiError (field errors on VALIDATION). */
  save: (id: string | undefined, body: ProductInput) => Promise<ApiListing>;
  adjustStock: (productId: string, variantId: string, delta: number) => Promise<void>;
};

/** Listings awaiting moderation: new submissions and edits to live listings. */
export const isAwaitingReview = (p: MerchantProduct) => p.status === 'pending_review' || p.status === 'published' && !!p.pendingRevision;

const StoreContext = createContext<Store | null>(null);

const PAGE = 50;
/**
 * Seller Centre lists, filters and sorts in the browser. The cap (10,000 listings)
 * is far above any current store; if it's ever reached the page says so.
 */
const MAX_PAGES = 200;

async function loadAll(status?: string): Promise<{items: ApiListing[];partial: boolean;}> {
  const out: ApiListing[] = [];
  let total = 0;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const q = new URLSearchParams({ page: String(page), pageSize: String(PAGE) });
    if (status) q.set('status', status);
    const r = await api<{total: number;items: ApiListing[];}>(`/merchant/products?${q.toString()}`);
    out.push(...r.items);
    total = r.total;
    if (out.length >= r.total || r.items.length < PAGE) break;
  }
  return { items: out, partial: out.length < total };
}

/** The signed-in merchant's listings, from the API (PRD §8.3). */
export function MerchantProductsProvider({ children }: {children: ReactNode;}) {
  const [raw, setRaw] = useState<Record<string, ApiListing>>({});
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [partial, setPartial] = useState(false);
  const [loadError, setLoadError] = useState<ApiError>();
  const [actionError, setActionError] = useState('');

  const reload = useCallback(async () => {
    try {
      const [live, archived, cats] = await Promise.all([loadAll(), loadAll('ARCHIVED'), api<Category[]>('/categories')]);
      setRaw(Object.fromEntries([...live.items, ...archived.items].map((p) => [p.id, p])));
      setPartial(live.partial || archived.partial);
      setCategories(cats);
      setLoadError(undefined);
    } catch (e) {
      setLoadError(e instanceof ApiError ? e : new ApiError(0, undefined, String(e), {}));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const put = (p: ApiListing) => setRaw((m) => ({ ...m, [p.id]: p }));

  const value = useMemo<Store>(
    () => ({
      products: Object.values(raw).map(fromListing),
      raw,
      categories,
      loading,
      partial,
      loadError,
      reload,
      actionError,
      setStatus: async (id, status) => {
        setActionError('');
        const action = status === 'pending_review' ? 'submit' : status === 'archived' ? 'archive' : 'restore';
        try {
          put(await api<ApiListing>(`/merchant/products/${id}/${action}`, { method: 'POST', body: {} }));
        } catch (e) {
          setActionError(
            e instanceof ApiError && e.code === 'VALIDATION' ?
            'This listing is missing details needed for review. Open it, complete the highlighted fields and submit from there.' :
            e instanceof Error ? e.message : 'That didn’t work. Please try again.'
          );
        }
      },
      save: async (id, body) => {
        const p = await api<ApiListing>(id ? `/merchant/products/${id}` : '/merchant/products', { method: id ? 'PUT' : 'POST', body });
        put(p);
        return p;
      },
      adjustStock: async (productId, variantId, delta) => {
        put(await api<ApiListing>(`/merchant/products/${productId}/stock`, { body: { adjustments: [{ variantId, delta }] } }));
      }
    }),
    [raw, categories, loading, partial, loadError, reload, actionError]
  );

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useMerchantStore(): Store {
  const store = useContext(StoreContext);
  if (!store) throw new Error('useMerchantStore must be used inside MerchantProductsProvider');
  return store;
}
