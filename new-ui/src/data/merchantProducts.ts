// Seller Centre listing types (PRD §8.3); data comes from the API (state/MerchantProductsStore).

/** Publication lifecycle for a merchant listing (PRD §8.3). */
export type ProductStatus = 'draft' | 'pending_review' | 'published' | 'rejected' | 'archived';

export type StockLevel = 'in' | 'low' | 'out';

export type ProductVariant = {
  id: string;
  /** Empty for a product with a single, unnamed variant. */
  name: string;
  sku: string;
  /** Whole naira. */
  price: number;
  stock: number;
};

export type MerchantProduct = {
  id: string;
  name: string;
  description: string;
  category: string;
  /** First image is the cover. */
  images: string[];
  variants: ProductVariant[];
  /** Total stock at or below this number counts as low. */
  lowStockAt: number;
  sold: number;
  status: ProductStatus;
  updatedAt: string;
  /** Feedback from marketplace moderation, shown when a listing is rejected. */
  moderationNote?: string;
  /**
   * Edits to a published listing awaiting review. Customers keep seeing the
   * live fields above until WakaTrade approves these. Stock is never part of a
   * revision; it changes immediately on the live variants.
   */
  pendingRevision?: ProductRevision;
  /** Why the last revision was rejected. The live listing was left unchanged. */
  revisionRejection?: {note: string;at: string;};
};

/** Content fields that need moderation when a published listing changes. */
export type ProductContent = Pick<MerchantProduct, 'name' | 'description' | 'category' | 'images'> & {
  variants: Omit<ProductVariant, 'stock'>[];
};

export type ProductRevision = ProductContent & {
  submittedAt: string;
  /** Stock for variants that exist only in this revision; applied on approval. */
  newVariantStock?: Record<string, number>;
};

export const productContent = (p: MerchantProduct): ProductContent => ({
  name: p.name,
  description: p.description,
  category: p.category,
  images: p.images,
  variants: p.variants.map(({ stock: _stock, ...rest }) => rest)
});

export const sameContent = (a: ProductContent, b: ProductContent) => JSON.stringify(a) === JSON.stringify(b);

export const productPrice = (p: MerchantProduct) => Math.min(...p.variants.map((v) => v.price));
export const productHasPriceRange = (p: MerchantProduct) => new Set(p.variants.map((v) => v.price)).size > 1;
export const productStock = (p: MerchantProduct) => p.variants.reduce((sum, v) => sum + v.stock, 0);


export const stockLevels: {id: StockLevel;label: string;}[] = [
{ id: 'in', label: 'In stock' },
{ id: 'low', label: 'Low stock' },
{ id: 'out', label: 'Out of stock' }];


export const merchantPriceRanges = [
{ id: '0-20k', label: '₦0 – ₦20,000', min: 0, max: 20000 },
{ id: '20k-50k', label: '₦20,000 – ₦50,000', min: 20000, max: 50000 },
{ id: '50k-100k', label: '₦50,000 – ₦100,000', min: 50000, max: 100000 },
{ id: '100k+', label: 'Over ₦100,000', min: 100000, max: Number.POSITIVE_INFINITY }];
