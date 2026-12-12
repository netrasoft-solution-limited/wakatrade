import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

/** Same limits as the Seller Centre form (new-ui/src/lib/productValidation.ts). */
export const LIMITS = {
  nameMin: 3,
  nameMax: 120,
  descriptionMin: 30,
  descriptionMax: 3000,
  imagesMax: 8,
  variantsMax: 50,
  priceMinKobo: 100 * 100,
  priceMaxKobo: 100_000_000 * 100,
  stockMax: 1_000_000,
};

export const SKU = /^[A-Z0-9][A-Z0-9-_.]{1,39}$/;
/**
 * A photo uploaded through WakaTrade: an https address from the storage provider
 * (whatever shape it returns) or the local folder in development. Whether it is
 * really this store's upload is checked against the Upload table when saving.
 */
export const UPLOADED_IMAGE =
  /^(https:\/\/[^\s"'<>]{8,500}|\/api\/v1\/files\/[0-9a-f-]{36}\.(jpg|png|webp))$/i;
/** Image references: bundled sample assets (site-relative) or uploads. */
const IMAGE = /^\/[\w.-]+\.(jpe?g|png|webp)$/i;
const isImage = (url: string) => IMAGE.test(url) || UPLOADED_IMAGE.test(url);

export class VariantInput {
  /** Existing variant; omit for a new one. */
  @IsOptional()
  @IsUUID()
  id?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  name?: string;

  @IsString()
  @MaxLength(40)
  sku!: string;

  @IsInt()
  @Min(0)
  @Max(LIMITS.priceMaxKobo * 10)
  priceKobo!: number;

  /** Units available. On a live listing this applies immediately. */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(LIMITS.stockMax)
  stock?: number;

  /**
   * The stock value the form was loaded with. When given, only the difference
   * is applied, so units sold while the merchant was editing aren't overwritten.
   */
  @IsOptional()
  @IsInt()
  @Min(0)
  stockSeen?: number;
}

export class ProductInput {
  @IsString()
  @MaxLength(LIMITS.nameMax + 20)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(LIMITS.descriptionMax + 100)
  description?: string;

  /** Category slug. */
  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9-]{2,60}$/)
  category?: string;

  @IsArray()
  @ArrayMaxSize(LIMITS.imagesMax)
  @IsString({ each: true })
  images!: string[];

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(LIMITS.variantsMax)
  @ValidateNested({ each: true })
  @Type(() => VariantInput)
  variants!: VariantInput[];

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(LIMITS.stockMax)
  lowStockAt?: number;

  /** Submit for review (new or not-yet-live listings). Ignored for live listings. */
  @IsOptional()
  @IsBoolean()
  submit?: boolean;
}

export class StockAdjustment {
  @IsUUID()
  variantId!: string;

  @IsInt()
  @Min(-LIMITS.stockMax)
  @Max(LIMITS.stockMax)
  delta!: number;
}

export class StockBody {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(LIMITS.variantsMax)
  @ValidateNested({ each: true })
  @Type(() => StockAdjustment)
  adjustments!: StockAdjustment[];
}

/** Moderated content of a listing — everything except stock (PRD §8.3). */
export type Content = {
  name: string;
  description: string;
  categoryId: string | null;
  images: string[];
  variants: {
    id?: string;
    name: string;
    sku: string;
    priceKobo: bigint;
    /** New variants only (in a revision): stock applied on approval. */
    stock?: number;
  }[];
};

export function normalise(
  input: ProductInput,
  categoryId: string | null,
): Content {
  return {
    name: input.name.trim().replace(/\s+/g, ' '),
    description: (input.description ?? '').trim(),
    categoryId,
    images: input.images.map((i) => i.trim()),
    variants: input.variants.map((v) => ({
      ...(v.id ? { id: v.id } : {}),
      name: (v.name ?? '').trim(),
      sku: v.sku.trim().toUpperCase(),
      priceKobo: BigInt(v.priceKobo),
      ...(v.id ? {} : { stock: v.stock ?? 0 }),
    })),
  };
}

export type FieldErrors = Record<string, string>;

/**
 * Business rules for a listing. `full` is for submitting or changing a live
 * listing; drafts need only a name and each variant's SKU and price.
 */
export function validateContent(c: Content, full: boolean): FieldErrors {
  const e: FieldErrors = {};
  if (!c.name) e.name = 'Enter a product name.';
  else if (c.name.length < LIMITS.nameMin)
    e.name = `Product name must be at least ${LIMITS.nameMin} characters.`;
  else if (c.name.length > LIMITS.nameMax)
    e.name = `Product name must be ${LIMITS.nameMax} characters or fewer.`;

  if (c.description.length > LIMITS.descriptionMax)
    e.description = `Description must be ${LIMITS.descriptionMax} characters or fewer.`;
  else if (full && c.description.length < LIMITS.descriptionMin)
    e.description = `Describe the product in at least ${LIMITS.descriptionMin} characters.`;

  if (full && !c.categoryId) e.category = 'Choose a category.';
  if (full && c.images.length === 0)
    e.images = 'Add at least one product photo.';
  c.images.forEach((url, i) => {
    if (!isImage(url))
      e[`images[${i}]`] = 'Upload the photo here (JPG, PNG or WebP).';
  });
  if (new Set(c.images).size !== c.images.length)
    e.images = 'The same photo is added twice.';

  const multi = c.variants.length > 1;
  const names = new Map<string, number>();
  const skus = new Map<string, number>();
  for (const v of c.variants) {
    if (v.name)
      names.set(
        v.name.toLowerCase(),
        (names.get(v.name.toLowerCase()) ?? 0) + 1,
      );
    skus.set(v.sku, (skus.get(v.sku) ?? 0) + 1);
  }
  c.variants.forEach((v, i) => {
    const at = `variants[${i}]`;
    const label = multi ? `Variant ${i + 1}` : 'Price';
    if (multi && full && !v.name)
      e[`${at}.name`] =
        `${label}: enter a variant name, such as "Black" or "Large".`;
    else if (v.name && (names.get(v.name.toLowerCase()) ?? 0) > 1)
      e[`${at}.name`] = `${label}: each variant needs a different name.`;
    if (!v.sku) e[`${at}.sku`] = `${label}: enter a SKU.`;
    else if (!SKU.test(v.sku))
      e[`${at}.sku`] =
        `${label}: use 2–40 capital letters, digits, dashes, dots or underscores.`;
    else if ((skus.get(v.sku) ?? 0) > 1)
      e[`${at}.sku`] = `${label}: each variant needs a different SKU.`;
    if (v.priceKobo < BigInt(LIMITS.priceMinKobo))
      e[`${at}.priceKobo`] =
        `${label}: price must be at least ₦${LIMITS.priceMinKobo / 100}.`;
    else if (v.priceKobo > BigInt(LIMITS.priceMaxKobo))
      e[`${at}.priceKobo`] =
        `${label}: price is too high. Check for extra zeros.`;
  });
  return e;
}

/** Content as stored in a revision (JSON can't hold BigInt). */
export const toJson = (c: Content) => ({
  ...c,
  variants: c.variants.map((v) => ({
    ...v,
    priceKobo: v.priceKobo.toString(),
  })),
});

export function fromJson(raw: unknown): Content {
  const c = raw as Omit<Content, 'variants'> & {
    variants: (Omit<Content['variants'][number], 'priceKobo'> & {
      priceKobo: string;
    })[];
    /** Older revisions kept new-variant stock separately. */
    newVariantStock?: Record<string, number>;
  };
  return {
    name: c.name,
    description: c.description,
    categoryId: c.categoryId ?? null,
    images: c.images,
    variants: c.variants.map((v) => ({
      ...(v.id ? { id: v.id } : {}),
      name: v.name,
      sku: v.sku,
      priceKobo: BigInt(v.priceKobo),
      ...(v.id ? {} : { stock: v.stock ?? 0 }),
    })),
  };
}

/** Whether two versions differ in anything a moderator must review (stock excluded). */
export function sameContent(a: Content, b: Content) {
  const key = (c: Content) =>
    JSON.stringify({
      ...c,
      variants: c.variants.map((v) => [
        v.id ?? null,
        v.name,
        v.sku,
        v.priceKobo.toString(),
      ]),
    });
  return key(a) === key(b);
}

/** What changed, for the moderator (PRD §9). */
export function diff(live: Content, next: Content) {
  const changed: string[] = [];
  if (live.name !== next.name) changed.push('name');
  if (live.description !== next.description) changed.push('description');
  if (live.categoryId !== next.categoryId) changed.push('category');
  if (JSON.stringify(live.images) !== JSON.stringify(next.images))
    changed.push('images');
  const liveById = new Map(live.variants.map((v) => [v.id, v]));
  const nextIds = new Set(next.variants.map((v) => v.id).filter(Boolean));
  const variants = {
    added: next.variants.filter((v) => !v.id).map((v) => v.sku),
    removed: live.variants.filter((v) => !nextIds.has(v.id)).map((v) => v.sku),
    changed: next.variants
      .filter((v) => v.id && liveById.has(v.id))
      .flatMap((v) => {
        const was = liveById.get(v.id)!;
        const fields = [
          ...(was.name !== v.name ? ['name'] : []),
          ...(was.sku !== v.sku ? ['sku'] : []),
          ...(was.priceKobo !== v.priceKobo ? ['price'] : []),
        ];
        return fields.length ? [{ sku: was.sku, fields }] : [];
      }),
  };
  if (
    variants.added.length ||
    variants.removed.length ||
    variants.changed.length ||
    live.variants.map((v) => v.id).join() !==
      next.variants.map((v) => v.id ?? '').join()
  )
    changed.push('variants');
  return { changed, variants };
}
