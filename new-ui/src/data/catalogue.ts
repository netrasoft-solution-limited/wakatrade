// Customer-facing catalogue types (PRD §6), as served by the API in naira for display.
import { naira } from '../lib/api';

/** Published reviews only; null when there are none. */
export type Rating = {average: number;count: number;} | null;

export type CatalogueVariant = {id: string;name: string;sku: string;price: number;stock: number;};

/** A full listing (product page). */
export type CatalogueProduct = {
  id: string;
  /** Store slug. */
  merchantId: string;
  name: string;
  description: string;
  category: string;
  images: string[];
  variants: CatalogueVariant[];
  sold: number;
  rating: Rating;
};

/** A listing in a grid (storefront, search). */
export type ProductSummary = {
  id: string;
  name: string;
  category: string;
  merchant: {slug: string;name: string;city: string;verified: boolean;};
  image: string | null;
  /** Naira. */
  minPrice: number;
  hasPriceRange: boolean;
  inStock: boolean;
  sold: number;
  rating: Rating;
};

export type DeliveryRate = {fee: number;days: string;};

export type Merchant = {
  id: string;
  name: string;
  city: string;
  verified: boolean;
  /** Address customers collect from; absent if the merchant offers no pickup. */
  pickup?: string;
  /** Merchant-managed delivery fees by state (PRD §12). States not listed aren't served. */
  deliveryRates: Record<string, DeliveryRate>;
};

/** Same list as the API (backend/src/common/nigeria.ts). */
export const nigerianStates = [
'Abia', 'Adamawa', 'Akwa Ibom', 'Anambra', 'Bauchi', 'Bayelsa', 'Benue', 'Borno', 'Cross River', 'Delta', 'Ebonyi', 'Edo',
'Ekiti', 'Enugu', 'FCT Abuja', 'Gombe', 'Imo', 'Jigawa', 'Kaduna', 'Kano', 'Katsina', 'Kebbi', 'Kogi', 'Kwara', 'Lagos',
'Nasarawa', 'Niger', 'Ogun', 'Ondo', 'Osun', 'Oyo', 'Plateau', 'Rivers', 'Sokoto', 'Taraba', 'Yobe', 'Zamfara'];

/** Storefront category names, in display order; the API's /categories is the source of truth. */
export const storefrontCategories = [
'Audio',
'Computer Accessories',
'Gaming',
'Wearables',
'Cables & Adapters',
'Drinks',
'Tea & Coffee',
'Snacks'];

export const minPrice = (p: CatalogueProduct) => Math.min(...p.variants.map((x) => x.price));
export const totalStock = (p: CatalogueProduct) => p.variants.reduce((s, x) => s + x.stock, 0);
export const variantLabel = (p: CatalogueProduct, variantId: string) => {
  const found = p.variants.find((x) => x.id === variantId);
  return found?.name ?? '';
};

/* ---------- API shapes and adapters ---------- */

export type ApiSummary = {
  id: string;
  name: string;
  category: {slug: string;name: string;} | null;
  store: {slug: string;name: string;city: string;verified: boolean;};
  imageUrl: string | null;
  minPriceKobo: number;
  hasPriceRange: boolean;
  inStock: boolean;
  soldCount: number;
  rating: Rating;
};

export type ApiProduct = {
  id: string;
  name: string;
  description: string;
  category: {slug: string;name: string;} | null;
  images: string[];
  soldCount: number;
  rating: Rating;
  variants: {id: string;name: string;sku: string;priceKobo: number;stock: number;}[];
  store: {
    slug: string;
    name: string;
    city: string;
    verified: boolean;
    pickupAddress: string | null;
    deliveryRates: {state: string;feeKobo: number;etaText: string;}[];
  };
};

export type ApiPage<T> = {page: number;pageSize: number;total: number;items: T[];};

export const fromSummary = (p: ApiSummary): ProductSummary => ({
  id: p.id,
  name: p.name,
  category: p.category?.name ?? '',
  merchant: p.store,
  image: p.imageUrl,
  minPrice: naira(p.minPriceKobo),
  hasPriceRange: p.hasPriceRange,
  inStock: p.inStock,
  sold: p.soldCount,
  rating: p.rating ?? null
});

export function fromProduct(p: ApiProduct): {product: CatalogueProduct;merchant: Merchant;} {
  return {
    product: {
      id: p.id,
      merchantId: p.store.slug,
      name: p.name,
      description: p.description,
      category: p.category?.name ?? '',
      images: p.images,
      sold: p.soldCount,
      rating: p.rating ?? null,
      variants: p.variants.map((v) => ({ id: v.id, name: v.name, sku: v.sku, price: naira(v.priceKobo), stock: v.stock }))
    },
    merchant: {
      id: p.store.slug,
      name: p.store.name,
      city: p.store.city,
      verified: p.store.verified,
      pickup: p.store.pickupAddress ?? undefined,
      deliveryRates: Object.fromEntries(p.store.deliveryRates.map((r) => [r.state, { fee: naira(r.feeKobo), days: r.etaText }]))
    }
  };
}
