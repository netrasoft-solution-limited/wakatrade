import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { kobo } from '../common/money';
import { PrismaService } from '../prisma/prisma.service';
import { expandWord } from './synonyms';
import type {
  ListProductsQuery,
  Paged,
  ProductSummary,
  Sort,
} from './catalogue.dto';

const DEFAULT_PAGE_SIZE = 24;

/** Escapes LIKE wildcards so user input is matched literally. */
const likeTerm = (word: string) =>
  `%${word.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

const orderBy: Record<Sort, Prisma.Sql> = {
  popular: Prisma.sql`p."soldCount" DESC`,
  'price-asc': Prisma.sql`v.min_price ASC`,
  'price-desc': Prisma.sql`v.min_price DESC`,
  newest: Prisma.sql`p."createdAt" DESC`,
};

type ListRow = {
  id: string;
  name: string;
  soldCount: number;
  categorySlug: string | null;
  categoryName: string | null;
  storeSlug: string;
  storeName: string;
  storeCity: string;
  verified: boolean;
  imageUrl: string | null;
  minPrice: bigint;
  maxPrice: bigint;
  totalStock: bigint;
  ratingAvg: number | null;
  ratingCount: number;
  total: bigint;
};

/**
 * Public catalogue (PRD §6.3, §14.1). Customers only ever see published listings
 * from approved merchants, with live content; pending revisions are never exposed.
 */
@Injectable()
export class CatalogueService {
  constructor(private readonly prisma: PrismaService) {}

  async categories() {
    return this.prisma.category.findMany({
      orderBy: { position: 'asc' },
      select: { slug: true, name: true },
    });
  }

  async list(query: ListProductsQuery): Promise<Paged<ProductSummary>> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? DEFAULT_PAGE_SIZE;
    const words = (query.q ?? '')
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 8);

    const conditions: Prisma.Sql[] = [
      Prisma.sql`p.status = 'PUBLISHED'`,
      Prisma.sql`m.status = 'APPROVED'`,
    ];
    if (query.category) conditions.push(Prisma.sql`c.slug = ${query.category}`);
    if (query.store) conditions.push(Prisma.sql`m.slug = ${query.store}`);
    // Every word must match, but a word matches through any of its synonyms.
    for (const w of words) {
      const any = expandWord(w).map(
        (x) =>
          Prisma.sql`concat_ws(' ', p.name, p.description, c.name, m.name) ILIKE ${likeTerm(x)}`,
      );
      conditions.push(Prisma.sql`(${Prisma.join(any, ' OR ')})`);
    }
    if (query.minPriceKobo !== undefined)
      conditions.push(Prisma.sql`v.min_price >= ${BigInt(query.minPriceKobo)}`);
    if (query.maxPriceKobo !== undefined)
      conditions.push(Prisma.sql`v.min_price <= ${BigInt(query.maxPriceKobo)}`);
    if (query.inStock) conditions.push(Prisma.sql`v.total_stock > 0`);
    if (query.deliversTo)
      conditions.push(
        Prisma.sql`EXISTS (SELECT 1 FROM "DeliveryRate" r WHERE r."merchantId" = m.id AND r.state = ${query.deliversTo})`,
      );

    const rows = await this.prisma.$queryRaw<ListRow[]>`
      WITH v AS (
        SELECT "productId", MIN("priceKobo") AS min_price, MAX("priceKobo") AS max_price, SUM(stock) AS total_stock
        FROM "Variant" WHERE "archivedAt" IS NULL GROUP BY "productId"
      )
      SELECT p.id, p.name, p."soldCount",
             c.slug AS "categorySlug", c.name AS "categoryName",
             m.slug AS "storeSlug", m.name AS "storeName", m.city AS "storeCity", (m."verifiedAt" IS NOT NULL) AS verified,
             (SELECT i.url FROM "ProductImage" i WHERE i."productId" = p.id ORDER BY i.position LIMIT 1) AS "imageUrl",
             v.min_price AS "minPrice", v.max_price AS "maxPrice", v.total_stock AS "totalStock",
             rv.avg AS "ratingAvg", COALESCE(rv.cnt, 0)::int AS "ratingCount",
             COUNT(*) OVER () AS total
      FROM "Product" p
      JOIN "Merchant" m ON m.id = p."merchantId"
      LEFT JOIN "Category" c ON c.id = p."categoryId"
      JOIN v ON v."productId" = p.id
      LEFT JOIN LATERAL (
        SELECT ROUND(AVG(r.rating)::numeric, 1)::float AS avg, COUNT(*) AS cnt
        FROM "Review" r WHERE r."productId" = p.id AND r.status = 'PUBLISHED'
      ) rv ON true
      WHERE ${Prisma.join(conditions, ' AND ')}
      ORDER BY (v.total_stock > 0) DESC, ${orderBy[query.sort ?? 'popular']}, p.id
      LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`;

    return {
      page,
      pageSize,
      total: rows.length ? Number(rows[0].total) : 0,
      items: rows.map((r) => ({
        id: r.id,
        name: r.name,
        category: r.categorySlug
          ? { slug: r.categorySlug, name: r.categoryName! }
          : null,
        store: {
          slug: r.storeSlug,
          name: r.storeName,
          city: r.storeCity,
          verified: r.verified,
        },
        imageUrl: r.imageUrl,
        minPriceKobo: kobo(r.minPrice),
        hasPriceRange: r.minPrice !== r.maxPrice,
        inStock: Number(r.totalStock) > 0,
        soldCount: r.soldCount,
        rating: r.ratingCount
          ? { average: r.ratingAvg ?? 0, count: r.ratingCount }
          : null,
      })),
    };
  }

  async product(id: string) {
    const p = await this.prisma.product.findFirst({
      where: { id, status: 'PUBLISHED', merchant: { status: 'APPROVED' } },
      include: {
        category: { select: { slug: true, name: true } },
        images: { orderBy: { position: 'asc' }, select: { url: true } },
        variants: { where: { archivedAt: null }, orderBy: { position: 'asc' } },
        merchant: {
          include: { deliveryRates: { orderBy: { feeKobo: 'asc' } } },
        },
      },
    });
    if (!p) throw new NotFoundException('Product not found');
    const ratings = await this.prisma.review.aggregate({
      where: { productId: id, status: 'PUBLISHED' },
      _avg: { rating: true },
      _count: true,
    });

    return {
      rating: ratings._count
        ? {
            average: Math.round((ratings._avg.rating ?? 0) * 10) / 10,
            count: ratings._count,
          }
        : null,
      id: p.id,
      name: p.name,
      description: p.description,
      category: p.category,
      images: p.images.map((i) => i.url),
      soldCount: p.soldCount,
      variants: p.variants.map((v) => ({
        id: v.id,
        name: v.name,
        sku: v.sku,
        priceKobo: kobo(v.priceKobo),
        stock: v.stock,
      })),
      store: {
        slug: p.merchant.slug,
        name: p.merchant.name,
        city: p.merchant.city,
        verified: p.merchant.verifiedAt !== null,
        pickupAddress: p.merchant.pickupAddress,
        deliveryRates: p.merchant.deliveryRates.map((r) => ({
          state: r.state,
          feeKobo: kobo(r.feeKobo),
          etaText: r.etaText,
        })),
      },
    };
  }

  async store(slug: string) {
    const m = await this.prisma.merchant.findFirst({
      where: { slug, status: 'APPROVED' },
      include: { deliveryRates: { orderBy: { feeKobo: 'asc' } } },
    });
    if (!m) throw new NotFoundException('Store not found');
    const [reviews, listings] = await Promise.all([
      this.prisma.review.aggregate({
        where: { merchantId: m.id, status: 'PUBLISHED' },
        _avg: { rating: true },
        _count: true,
      }),
      this.prisma.product.count({
        where: { merchantId: m.id, status: 'PUBLISHED' },
      }),
    ]);
    return {
      slug: m.slug,
      name: m.name,
      city: m.city,
      state: m.state,
      verified: m.verifiedAt !== null,
      /** What the store sells, in its own words. */
      sells: m.sells,
      /** On WakaTrade since (approval date). */
      since: m.verifiedAt,
      listings,
      rating: reviews._count
        ? {
            average: Math.round((reviews._avg.rating ?? 0) * 10) / 10,
            count: reviews._count,
          }
        : null,
      pickupAddress: m.pickupAddress,
      deliveryRates: m.deliveryRates.map((r) => ({
        state: r.state,
        feeKobo: kobo(r.feeKobo),
        etaText: r.etaText,
      })),
    };
  }
}
