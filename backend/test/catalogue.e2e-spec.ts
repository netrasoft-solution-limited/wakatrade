/**
 * Catalogue API against the seeded development database (`npm run db:seed`).
 * Read-only apart from one fixture listing, archived when its test ends.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/main';
import { PrismaService } from '../src/prisma/prisma.service';

type Summary = {
  id: string;
  name: string;
  inStock: boolean;
  minPriceKobo: number;
  store: { slug: string };
};
type ListBody = {
  items: Summary[];
  total: number;
  page: number;
  pageSize: number;
};

describe('Catalogue API', () => {
  let app: INestApplication<App>;
  /** Published listings from approved merchants (other suites add test fixtures). */
  let published: number;
  const api = () => request(app.getHttpServer());

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    published = await app.get(PrismaService).product.count({
      where: { status: 'PUBLISHED', merchant: { status: 'APPROVED' } },
    });
    expect(published).toBeGreaterThanOrEqual(13);
  });

  afterAll(async () => {
    await app.close();
  });

  it('reports healthy dependencies', async () => {
    const res = await api().get('/api/v1/health').expect(200);
    expect(res.body).toEqual({
      status: 'ok',
      checks: { database: true, redis: true },
    });
  });

  it('lists categories in display order', async () => {
    const res = await api().get('/api/v1/categories').expect(200);
    const seeded = [
      'audio',
      'computer-accessories',
      'gaming',
      'wearables',
      'cables-and-adapters',
      'drinks',
      'tea-and-coffee',
      'snacks',
    ];
    // Other tests add their own categories to the shared database; the
    // standard ones must all be there, in display order.
    const slugs = (res.body as { slug: string }[]).map((c) => c.slug);
    expect(slugs.filter((x) => seeded.includes(x))).toEqual(seeded);
  });

  it('returns only published listings, out-of-stock last', async () => {
    const body = (await api().get('/api/v1/products?pageSize=48').expect(200))
      .body as ListBody;
    expect(body.total).toBe(published);
    const names = body.items.map((i) => i.name);
    expect(names).not.toContain('Rose Gold Smartwatch'); // pending review
    expect(names).not.toContain('Protective Travel Case'); // draft
    expect(names).not.toContain('Compact USB-C to USB-A Adapter'); // rejected
    expect(names).not.toContain('Wired Earbuds (2025 model)'); // archived
    const firstOut = body.items.findIndex((i) => !i.inStock);
    expect(firstOut).toBeGreaterThan(0);
    expect(body.items.slice(firstOut).every((i) => !i.inStock)).toBe(true);
  });

  it('searches every word across name, category and store', async () => {
    const one = (
      await api()
        .get('/api/v1/products')
        .query({ q: 'wireless earbuds' })
        .expect(200)
    ).body as ListBody;
    expect(one.items.map((i) => i.name)).toEqual(['Wireless Earbuds Pro']);
    const byStore = (
      await api().get('/api/v1/products').query({ q: 'basira' }).expect(200)
    ).body as ListBody;
    expect(byStore.total).toBe(4);
  });

  it('treats search input literally (no SQL or LIKE wildcards)', async () => {
    await api()
      .get('/api/v1/products')
      .query({ q: `'; DROP TABLE "Product"; --` })
      .expect(200);
    const pct = (
      await api().get('/api/v1/products').query({ q: '%' }).expect(200)
    ).body as ListBody;
    expect(pct.total).toBe(0);
    const still = (await api().get('/api/v1/products').expect(200))
      .body as ListBody;
    expect(still.total).toBe(published);
  });

  it('filters by category and sorts by price', async () => {
    const body = (
      await api()
        .get('/api/v1/products?category=cables-and-adapters&sort=price-asc')
        .expect(200)
    ).body as ListBody;
    expect(body.items.map((i) => i.minPriceKobo)).toEqual([600_000, 850_000]);
  });

  it('paginates', async () => {
    const p1 = (
      await api().get('/api/v1/products?pageSize=5&page=1').expect(200)
    ).body as ListBody;
    const p3 = (
      await api().get('/api/v1/products?pageSize=5&page=3').expect(200)
    ).body as ListBody;
    expect(p1.items).toHaveLength(5);
    expect(p3.items).toHaveLength(Math.min(5, Math.max(0, published - 10)));
    expect(p1.total).toBe(published);
  });

  it('rejects invalid queries', async () => {
    await api().get('/api/v1/products?sort=evil').expect(400);
    await api().get('/api/v1/products?pageSize=1000').expect(400);
    await api().get('/api/v1/products?category=DROP%20TABLE').expect(400);
    await api().get('/api/v1/products?unknown=1').expect(400);
  });

  it('shows live content for a listing with a pending edit', async () => {
    // Its own fixture: a live listing with a pending edit that changes price and text.
    const prisma = app.get(PrismaService);
    const tag = Math.random().toString(36).slice(2, 8).toUpperCase();
    const store = await prisma.merchant.findUniqueOrThrow({
      where: { slug: 'gadgethub-ng' },
    });
    const product = await prisma.product.create({
      data: {
        merchantId: store.id,
        name: `Pending Edit Fixture ${tag}`,
        description: 'The live description.',
        status: 'PUBLISHED',
        variants: {
          create: [
            {
              merchantId: store.id,
              sku: `PEF-${tag}`,
              priceKobo: 3_200_000n,
              stock: 5,
            },
          ],
        },
      },
      include: { variants: true },
    });
    await prisma.productRevision.create({
      data: {
        productId: product.id,
        content: {
          name: product.name,
          description: 'A proposed description customers must not see yet.',
          categoryId: null,
          images: [],
          variants: [
            {
              id: product.variants[0].id,
              name: '',
              sku: `PEF-${tag}`,
              priceKobo: '2950000',
            },
          ],
        },
      },
    });
    try {
      const res = await api().get(`/api/v1/products/${product.id}`).expect(200);
      const body = res.body as {
        description: string;
        variants: { priceKobo: number }[];
        store: { deliveryRates: unknown[] };
      };
      expect(body.variants[0].priceKobo).toBe(3_200_000); // live ₦32,000, not the pending ₦29,500
      expect(body.description).toBe('The live description.');
      expect(body.store.deliveryRates).toHaveLength(7);
    } finally {
      await prisma.product.update({
        where: { id: product.id },
        data: { status: 'ARCHIVED' },
      });
    }
  });

  it('404s unknown products and 400s malformed ids', async () => {
    await api()
      .get('/api/v1/products/00000000-0000-4000-8000-000000000000')
      .expect(404);
    await api().get('/api/v1/products/not-a-uuid').expect(400);
  });

  it('serves store details and products', async () => {
    const store = await api()
      .get('/api/v1/stores/iya-basira-provisions')
      .expect(200);
    expect(store.body).toMatchObject({
      name: 'Iya Basira Provisions',
      verified: true,
      pickupAddress: 'Shop 14, Bodija Market, Ibadan',
    });
    const body = store.body as {
      listings: number;
      since: string | null;
      rating: { average: number; count: number } | null;
    };
    expect(body.listings).toBeGreaterThan(0);
    expect(body.since).not.toBeNull();
    if (body.rating) {
      expect(body.rating.average).toBeGreaterThanOrEqual(1);
      expect(body.rating.average).toBeLessThanOrEqual(5);
    }
    const products = (
      await api()
        .get('/api/v1/stores/iya-basira-provisions/products')
        .expect(200)
    ).body as ListBody;
    expect(
      products.items.every((i) => i.store.slug === 'iya-basira-provisions'),
    ).toBe(true);
    await api().get('/api/v1/stores/no-such-store').expect(404);
  });
});
