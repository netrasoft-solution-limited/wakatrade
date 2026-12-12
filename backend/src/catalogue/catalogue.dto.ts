import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

import { NIGERIAN_STATES } from '../common/nigeria';

export const SORTS = ['popular', 'price-asc', 'price-desc', 'newest'] as const;
export type Sort = (typeof SORTS)[number];

export class ListProductsQuery {
  /** Free-text search across name, description, category and merchant. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  /** Category slug, e.g. `computer-accessories`. */
  @IsOptional()
  @Matches(/^[a-z0-9-]{1,60}$/)
  category?: string;

  /** Merchant (store) slug. */
  @IsOptional()
  @Matches(/^[a-z0-9-]{1,60}$/)
  store?: string;

  @IsOptional()
  @IsIn(SORTS)
  sort?: Sort;

  /** Lowest "from" price, in kobo. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  minPriceKobo?: number;

  /** Highest "from" price, in kobo. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  maxPriceKobo?: number;

  /** Only listings with stock (`true`). */
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  inStock?: boolean;

  /** Only stores that deliver to this state (exact name, e.g. `Oyo`). */
  @IsOptional()
  @IsIn(NIGERIAN_STATES)
  deliversTo?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(48)
  pageSize?: number;
}

export type ProductSummary = {
  id: string;
  name: string;
  category: { slug: string; name: string } | null;
  store: { slug: string; name: string; city: string; verified: boolean };
  imageUrl: string | null;
  minPriceKobo: number;
  hasPriceRange: boolean;
  inStock: boolean;
  soldCount: number;
  /** Published reviews only; null when there are none. */
  rating: { average: number; count: number } | null;
};

export type Paged<T> = {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
};
