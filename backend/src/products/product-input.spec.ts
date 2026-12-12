import 'reflect-metadata';
import {
  diff,
  fromJson,
  sameContent,
  toJson,
  validateContent,
  type Content,
} from './product-input';

const base = (): Content => ({
  name: 'Ergonomic Wireless Mouse',
  description: 'Vertical mouse that reduces wrist strain, with silent clicks.',
  categoryId: 'cat-1',
  images: ['/mouse.jpg'],
  variants: [
    { id: 'v1', name: 'Black', sku: 'WT-MOU-ERG-BK', priceKobo: 2_450_000n },
    { id: 'v2', name: 'Grey', sku: 'WT-MOU-ERG-GY', priceKobo: 2_450_000n },
  ],
});

describe('listing validation', () => {
  it('accepts a complete listing', () => {
    expect(validateContent(base(), true)).toEqual({});
  });

  it('needs only a name, SKUs and prices for a draft', () => {
    const draft: Content = {
      ...base(),
      description: '',
      categoryId: null,
      images: [],
      variants: [{ name: '', sku: 'DRAFT-1', priceKobo: 10_000n }],
    };
    expect(validateContent(draft, false)).toEqual({});
    expect(Object.keys(validateContent(draft, true)).sort()).toEqual([
      'category',
      'description',
      'images',
    ]);
  });

  it('reports each variant problem against its field', () => {
    const c = base();
    c.variants[1] = {
      ...c.variants[1],
      name: 'black',
      sku: 'WT-MOU-ERG-BK',
      priceKobo: 5_000n,
    };
    c.variants.push({ name: '', sku: 'bad sku', priceKobo: 1_000_000_000_01n });
    expect(validateContent(c, true)).toEqual({
      'variants[0].name': 'Variant 1: each variant needs a different name.',
      'variants[0].sku': 'Variant 1: each variant needs a different SKU.',
      'variants[1].name': 'Variant 2: each variant needs a different name.',
      'variants[1].sku': 'Variant 2: each variant needs a different SKU.',
      'variants[1].priceKobo': 'Variant 2: price must be at least ₦100.',
      'variants[2].name':
        'Variant 3: enter a variant name, such as "Black" or "Large".',
      'variants[2].sku':
        'Variant 3: use 2–40 capital letters, digits, dashes, dots or underscores.',
      'variants[2].priceKobo':
        'Variant 3: price is too high. Check for extra zeros.',
    });
  });

  it('only accepts bundled images and photos uploaded through WakaTrade', () => {
    const c = {
      ...base(),
      images: [
        '/ok.webp',
        'https://media.publit.io/file/qAfRRgxx.jpg',
        '/api/v1/files/0f8fad5b-d9cb-469f-a165-70867728950e.png',
        'http://plain.example/x.jpg',
        'javascript:alert(1)',
        'https://images.example.com/hotlinked.jpg',
        'https://media.publit.io/file/x.gif',
      ],
    };
    const bad = 'Upload the photo here (JPG, PNG or WebP).';
    // https addresses pass here; whether they're the store's own uploads is checked on save.
    expect(validateContent(c, true)).toEqual({
      'images[3]': bad,
      'images[4]': bad,
    });
  });
});

describe('change detection', () => {
  it('treats stock as outside moderated content', () => {
    const withNew = base();
    withNew.variants.push({
      name: 'Pink',
      sku: 'WT-MOU-ERG-PK',
      priceKobo: 2_450_000n,
      stock: 4,
    });
    const again = fromJson(toJson(withNew));
    expect(sameContent(withNew, again)).toBe(true);
    expect(again.variants[2].stock).toBe(4);
    expect(sameContent(base(), withNew)).toBe(false);
  });

  it('describes what a moderator needs to look at', () => {
    const next = base();
    next.name = 'Ergonomic Vertical Mouse';
    next.variants = [
      { ...next.variants[0], priceKobo: 2_200_000n },
      { name: 'Pink', sku: 'WT-MOU-ERG-PK', priceKobo: 2_450_000n, stock: 3 },
    ];
    expect(diff(base(), next)).toEqual({
      changed: ['name', 'variants'],
      variants: {
        added: ['WT-MOU-ERG-PK'],
        removed: ['WT-MOU-ERG-GY'],
        changed: [{ sku: 'WT-MOU-ERG-BK', fields: ['price'] }],
      },
    });
    expect(diff(base(), base()).changed).toEqual([]);
  });

  it('reads revisions saved in the older format', () => {
    const c = fromJson({
      name: 'X',
      description: '',
      categoryId: 'c',
      images: [],
      variants: [{ id: 'v1', name: '', sku: 'A1', priceKobo: '10000' }],
      newVariantStock: {},
    });
    expect(c.variants[0]).toEqual({
      id: 'v1',
      name: '',
      sku: 'A1',
      priceKobo: 10_000n,
    });
  });
});
