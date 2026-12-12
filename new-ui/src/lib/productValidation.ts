// Client-side checks for the merchant product form (PRD §8.3). The backend
// must repeat every rule; these exist to give merchants fast feedback.

export type VariantDraft = {
  /** Stable React key; also used in field ids. */
  key: string;
  /** Present when editing an existing variant. */
  id?: string;
  name: string;
  sku: string;
  price: string;
  stock: string;
};

export type ProductDraft = {
  name: string;
  description: string;
  category: string;
  images: string[];
  lowStockAt: string;
  variants: VariantDraft[];
};

export type SaveMode = 'draft' | 'submit';

/** Keyed by the id of the field that has the problem, so errors can link to it. */
export type FormErrors = Record<string, string>;

export const LIMITS = {
  nameMin: 3,
  nameMax: 120,
  descriptionMin: 30,
  descriptionMax: 3000,
  imagesMax: 8,
  imageBytesMax: 5 * 1024 * 1024,
  imageTypes: ['image/jpeg', 'image/png', 'image/webp'],
  variantsMax: 50,
  priceMin: 100,
  priceMax: 100_000_000,
  stockMax: 1_000_000
};

export const fieldIds = {
  name: 'product-name',
  description: 'product-description',
  category: 'product-category',
  images: 'product-images',
  lowStockAt: 'product-low-stock',
  variants: 'product-variants',
  variant: (key: string, field: 'name' | 'sku' | 'price' | 'stock') => `variant-${key}-${field}`
};

/** Parses a whole-number field, allowing thousands separators. Returns null if invalid. */
export function parseWhole(value: string): number | null {
  const cleaned = value.replace(/[,\s]/g, '');
  if (!/^\d+$/.test(cleaned)) return null;
  return Number(cleaned);
}

export const normaliseSku = (sku: string) => sku.trim().toUpperCase();

/**
 * Drafts need only a name, but any value entered must be well formed.
 * Submitting for review needs everything.
 */
export function validateProduct(d: ProductDraft, mode: SaveMode, skusInOtherProducts: Set<string>): FormErrors {
  const errors: FormErrors = {};
  const full = mode === 'submit';
  const name = d.name.trim();
  const description = d.description.trim();

  if (!name) errors[fieldIds.name] = 'Enter a product name.';else
  if (name.length < LIMITS.nameMin) errors[fieldIds.name] = `Product name must be at least ${LIMITS.nameMin} characters.`;else
  if (name.length > LIMITS.nameMax) errors[fieldIds.name] = `Product name must be ${LIMITS.nameMax} characters or fewer.`;

  if (description.length > LIMITS.descriptionMax) {
    errors[fieldIds.description] = `Description must be ${LIMITS.descriptionMax} characters or fewer.`;
  } else if (full && description.length < LIMITS.descriptionMin) {
    errors[fieldIds.description] = `Describe the product in at least ${LIMITS.descriptionMin} characters.`;
  }

  if (full && !d.category) errors[fieldIds.category] = 'Choose a category.';
  if (full && d.images.length === 0) errors[fieldIds.images] = 'Add at least one product photo.';

  if (d.lowStockAt.trim() && parseWhole(d.lowStockAt) === null) {
    errors[fieldIds.lowStockAt] = 'Enter a whole number, such as 5.';
  }

  const multi = d.variants.length > 1;
  const seenNames = new Map<string, number>();
  const seenSkus = new Map<string, number>();
  d.variants.forEach((v) => {
    const n = v.name.trim().toLowerCase();
    const s = normaliseSku(v.sku);
    if (n) seenNames.set(n, (seenNames.get(n) ?? 0) + 1);
    if (s) seenSkus.set(s, (seenSkus.get(s) ?? 0) + 1);
  });

  d.variants.forEach((v, i) => {
    const label = multi ? `Variant ${i + 1}` : 'The product';
    const name = v.name.trim();
    const sku = normaliseSku(v.sku);

    if (multi && full && !name) errors[fieldIds.variant(v.key, 'name')] = `${label}: enter a variant name, such as "Black" or "Large".`;else
    if (name && (seenNames.get(name.toLowerCase()) ?? 0) > 1) errors[fieldIds.variant(v.key, 'name')] = `${label}: each variant needs a different name.`;

    if (!sku) {
      if (full) errors[fieldIds.variant(v.key, 'sku')] = `${label}: enter a SKU.`;
    } else if (!/^[A-Z0-9][A-Z0-9-_.]{1,39}$/.test(sku)) {
      errors[fieldIds.variant(v.key, 'sku')] = `${label}: SKU can use letters, numbers, - _ and . (2–40 characters).`;
    } else if ((seenSkus.get(sku) ?? 0) > 1) {
      errors[fieldIds.variant(v.key, 'sku')] = `${label}: SKU is used by another variant of this product.`;
    } else if (skusInOtherProducts.has(sku)) {
      errors[fieldIds.variant(v.key, 'sku')] = `${label}: SKU is already used by another of your products.`;
    }

    if (!v.price.trim()) {
      if (full) errors[fieldIds.variant(v.key, 'price')] = `${label}: enter a price.`;
    } else {
      const price = parseWhole(v.price);
      if (price === null) errors[fieldIds.variant(v.key, 'price')] = `${label}: enter the price in whole naira, such as 25000.`;else
      if (price < LIMITS.priceMin) errors[fieldIds.variant(v.key, 'price')] = `${label}: price must be at least ₦${LIMITS.priceMin}.`;else
      if (price > LIMITS.priceMax) errors[fieldIds.variant(v.key, 'price')] = `${label}: price is too high. Check for extra zeros.`;
    }

    if (!v.stock.trim()) {
      if (full) errors[fieldIds.variant(v.key, 'stock')] = `${label}: enter the quantity in stock (0 if none).`;
    } else {
      const stock = parseWhole(v.stock);
      if (stock === null) errors[fieldIds.variant(v.key, 'stock')] = `${label}: stock must be a whole number.`;else
      if (stock > LIMITS.stockMax) errors[fieldIds.variant(v.key, 'stock')] = `${label}: stock is too high. Check for extra zeros.`;
    }
  });

  return errors;
}
