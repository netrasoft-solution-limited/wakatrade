/**
 * Seller Centre listings and admin moderation (PRD §8.3, §9): drafts, review,
 * live edits as revisions, stock outside moderation, takedown, access rules.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { SessionService } from '../src/auth/session.service';
import { UsersService } from '../src/auth/users.service';
import { configureApp } from '../src/main';
import { PrismaService } from '../src/prisma/prisma.service';

const naira = (n: number) => n * 100;
const tag = Math.random().toString(36).slice(2, 7).toUpperCase();
const rnd = () => String(Math.floor(Math.random() * 1e7)).padStart(7, '0');

type Variant = {
  id: string;
  name: string;
  sku: string;
  priceKobo: number;
  stock: number;
};
type View = {
  id: string;
  status: string;
  name: string;
  variants: Variant[];
  totalStock: number;
  stockLevel: string;
  moderationNote: string | null;
  contentVersion: number;
  pendingRevision: {
    version: number;
    name: string;
    variants: (Omit<Variant, 'id'> & { id: string | null })[];
  } | null;
  revisionRejection: { note: string } | null;
};
type Review = View & {
  review: { kind: string; version: number; changed?: string[] } | null;
};

describe('Merchant products and moderation', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const api = () => request(app.getHttpServer());
  let shop = { id: '', slug: '', auth: '', phone: '' };
  let unverified = { auth: '' };
  let otherShop = { auth: '' };
  let adminAuth = '';
  let customerAuth = '';

  async function staff(roles: ('MERCHANT' | 'ADMIN')[], merchantId?: string) {
    const phone = `+234808${rnd()}`;
    const user = await prisma.user.create({
      data: {
        name: `Staff ${tag}`,
        phone,
        email: `p-${rnd()}-${tag.toLowerCase()}@example.test`,
        roles: { create: roles.map((role) => ({ role })) },
        ...(merchantId
          ? { memberships: { create: [{ merchantId, role: 'OWNER' }] } }
          : {}),
      },
    });
    const { token } = await app.get(SessionService).create(user.id, 'password');
    return { auth: `Bearer ${token}`, phone };
  }

  async function store(
    status: 'APPROVED' | 'PENDING_VERIFICATION',
    key: string,
  ) {
    return prisma.merchant.create({
      data: {
        slug: `prod-${key}-${tag.toLowerCase()}`,
        name: `Products ${key} ${tag}`,
        city: 'Lagos',
        state: 'Lagos',
        status,
        verifiedAt: status === 'APPROVED' ? new Date() : null,
        deliveryRates: {
          create: [{ state: 'Lagos', feeKobo: 100_000n, etaText: '1 day' }],
        },
      },
    });
  }

  const complete = (sku: string, extra: object = {}) => ({
    name: `Ergonomic Wireless Mouse ${tag}`,
    description:
      'Vertical ergonomic mouse that reduces wrist strain, with silent clicks.',
    category: 'computer-accessories',
    images: ['/c62286a3-76c0-4a86-840c-b46ccf204556.jpg'],
    variants: [
      { name: 'Black', sku: `${sku}-BK`, priceKobo: naira(24_500), stock: 10 },
      { name: 'Grey', sku: `${sku}-GY`, priceKobo: naira(24_500), stock: 3 },
    ],
    lowStockAt: 5,
    ...extra,
  });

  /** The editor form for a view: same content, stock as loaded. */
  const form = (v: View, patch: Partial<Record<'name', string>> = {}) => ({
    name: patch.name ?? v.name,
    description:
      'Vertical ergonomic mouse that reduces wrist strain, with silent clicks.',
    category: 'computer-accessories',
    images: ['/c62286a3-76c0-4a86-840c-b46ccf204556.jpg'],
    variants: v.variants.map((x) => ({
      id: x.id,
      name: x.name,
      sku: x.sku,
      priceKobo: x.priceKobo,
      stock: x.stock,
      stockSeen: x.stock,
    })),
  });

  const mine = async (id: string, auth = shop.auth) =>
    (
      await api()
        .get(`/api/v1/merchant/products/${id}`)
        .set('Authorization', auth)
        .expect(200)
    ).body as View;
  const review = async (id: string) =>
    (
      await api()
        .get(`/api/v1/admin/moderation/products/${id}`)
        .set('Authorization', adminAuth)
        .expect(200)
    ).body as Review;
  const decide = (id: string, action: 'approve' | 'reject', body: object) =>
    api()
      .post(`/api/v1/admin/moderation/products/${id}/${action}`)
      .set('Authorization', adminAuth)
      .send(body);
  const publicView = (id: string) => api().get(`/api/v1/products/${id}`);

  async function publish(sku: string) {
    const created = (
      await api()
        .post('/api/v1/merchant/products')
        .set('Authorization', shop.auth)
        .send(complete(sku, { submit: true }))
        .expect(201)
    ).body as View;
    await decide(created.id, 'approve', {
      version: created.contentVersion,
    }).expect(200);
    return mine(created.id);
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication({ rawBody: true });
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);

    const s = await store('APPROVED', 'main');
    shop = { id: s.id, slug: s.slug, ...(await staff(['MERCHANT'], s.id)) };
    unverified = await staff(
      ['MERCHANT'],
      (await store('PENDING_VERIFICATION', 'new')).id,
    );
    otherShop = await staff(
      ['MERCHANT'],
      (await store('APPROVED', 'other')).id,
    );
    adminAuth = (await staff(['ADMIN'])).auth;
    const c = await app
      .get(UsersService)
      .customerForVerifiedPhone(`+234809${rnd()}`, 'Shopper');
    customerAuth = `Bearer ${(await app.get(SessionService).create(c.id, 'sms_otp')).token}`;
  });

  afterAll(async () => {
    await prisma.product.updateMany({
      where: { merchant: { slug: { contains: tag.toLowerCase() } } },
      data: { status: 'ARCHIVED' },
    });
    await app.close();
  });

  it('saves drafts with little detail and checks everything on submit', async () => {
    const draft = (
      await api()
        .post('/api/v1/merchant/products')
        .set('Authorization', shop.auth)
        .send({
          name: `Draft mouse ${tag}`,
          images: [],
          variants: [{ sku: `D${tag}-1`, priceKobo: naira(5_000) }],
        })
        .expect(201)
    ).body as View;
    expect(draft).toMatchObject({
      status: 'DRAFT',
      totalStock: 0,
      stockLevel: 'out',
    });

    const bad = await api()
      .post('/api/v1/merchant/products')
      .set('Authorization', shop.auth)
      .send({
        name: 'ab',
        images: [],
        variants: [{ sku: 'x y', priceKobo: 5 }],
      })
      .expect(400);
    expect((bad.body as { errors: Record<string, string> }).errors).toEqual({
      name: 'Product name must be at least 3 characters.',
      'variants[0].sku':
        'Price: use 2–40 capital letters, digits, dashes, dots or underscores.',
      'variants[0].priceKobo': 'Price: price must be at least ₦100.',
    });

    const incomplete = await api()
      .post(`/api/v1/merchant/products/${draft.id}/submit`)
      .set('Authorization', shop.auth)
      .expect(400);
    expect(
      Object.keys((incomplete.body as { errors: object }).errors).sort(),
    ).toEqual(['category', 'description', 'images']);

    // SKUs are unique within the store.
    const clash = await api()
      .post('/api/v1/merchant/products')
      .set('Authorization', shop.auth)
      .send({
        name: 'Clash',
        images: [],
        variants: [{ sku: `D${tag}-1`, priceKobo: naira(100) }],
      })
      .expect(400);
    expect(
      (clash.body as { errors: Record<string, string> }).errors[
        'variants[0].sku'
      ],
    ).toContain('already used');

    // An unverified store can draft but not submit.
    await api()
      .post('/api/v1/merchant/products')
      .set('Authorization', unverified.auth)
      .send(complete(`U${tag}`))
      .expect(201);
    const blocked = await api()
      .post('/api/v1/merchant/products')
      .set('Authorization', unverified.auth)
      .send(complete(`U2${tag}`, { submit: true }))
      .expect(409);
    expect((blocked.body as { code: string }).code).toBe('STORE_NOT_APPROVED');
  });

  it('keeps stores and roles apart', async () => {
    const p = (
      await api()
        .post('/api/v1/merchant/products')
        .set('Authorization', shop.auth)
        .send(complete(`A${tag}`))
        .expect(201)
    ).body as View;
    await api()
      .get(`/api/v1/merchant/products/${p.id}`)
      .set('Authorization', otherShop.auth)
      .expect(404);
    await api()
      .put(`/api/v1/merchant/products/${p.id}`)
      .set('Authorization', otherShop.auth)
      .send(complete(`A${tag}`))
      .expect(404);
    await api()
      .get('/api/v1/merchant/products')
      .set('Authorization', customerAuth)
      .expect(403);
    await api()
      .get('/api/v1/admin/moderation')
      .set('Authorization', shop.auth)
      .expect(403);
    await api().get('/api/v1/admin/moderation').expect(401);
    const list = (
      await api()
        .get('/api/v1/merchant/products')
        .set('Authorization', otherShop.auth)
        .expect(200)
    ).body as { items: { id: string }[] };
    expect(list.items.map((i) => i.id)).not.toContain(p.id);
  });

  it('publishes a new listing only when the moderator approves the version they reviewed', async () => {
    const p = (
      await api()
        .post('/api/v1/merchant/products')
        .set('Authorization', shop.auth)
        .send(complete(`N${tag}`, { submit: true }))
        .expect(201)
    ).body as View;
    expect(p.status).toBe('PENDING_REVIEW');
    await publicView(p.id).expect(404);

    const queue = (
      await api()
        .get('/api/v1/admin/moderation?kind=new')
        .set('Authorization', adminAuth)
        .expect(200)
    ).body as { items: { productId: string; kind: string; version: number }[] };
    const item = queue.items.find((i) => i.productId === p.id)!;
    expect(item.kind).toBe('new');

    // The merchant edits while the moderator is looking.
    await api()
      .put(`/api/v1/merchant/products/${p.id}`)
      .set('Authorization', shop.auth)
      .send({ ...form(p, { name: `Ergonomic Vertical Mouse ${tag}` }) })
      .expect(200);
    const stale = await decide(p.id, 'approve', {
      version: item.version,
    }).expect(409);
    expect((stale.body as { code: string }).code).toBe('CHANGED_SINCE_REVIEW');
    expect((await mine(p.id)).status).toBe('PENDING_REVIEW'); // still in the queue

    const r = await review(p.id);
    expect(r.review).toMatchObject({ kind: 'new' });
    await decide(p.id, 'approve', { version: r.review!.version }).expect(200);
    const live = (await publicView(p.id).expect(200)).body as { name: string };
    expect(live.name).toBe(`Ergonomic Vertical Mouse ${tag}`);
    expect(
      await prisma.auditLog.count({
        where: { targetId: p.id, action: 'listing.approved' },
      }),
    ).toBe(1);
    const alert = await prisma.message.findFirst({
      where: { phone: shop.phone },
      orderBy: { createdAt: 'desc' },
    });
    expect(JSON.stringify(alert?.body)).toContain('is now live');
  });

  it('rejects with a note the merchant sees, and resubmitting clears it', async () => {
    const p = (
      await api()
        .post('/api/v1/merchant/products')
        .set('Authorization', shop.auth)
        .send(complete(`R${tag}`, { submit: true }))
        .expect(201)
    ).body as View;
    await decide(p.id, 'reject', {
      version: p.contentVersion,
      note: 'x',
    }).expect(400);
    await decide(p.id, 'reject', {
      version: p.contentVersion,
      note: 'Photo shows a different model.',
    }).expect(200);
    const rejected = await mine(p.id);
    expect(rejected).toMatchObject({
      status: 'REJECTED',
      moderationNote: 'Photo shows a different model.',
    });
    const again = (
      await api()
        .put(`/api/v1/merchant/products/${p.id}`)
        .set('Authorization', shop.auth)
        .send({ ...form(rejected), submit: true })
        .expect(200)
    ).body as View;
    expect(again).toMatchObject({
      status: 'PENDING_REVIEW',
      moderationNote: null,
    });
  });

  it('applies stock to a live listing at once and holds content changes for review', async () => {
    const live = await publish(`L${tag}`);
    const [black, grey] = live.variants;

    // A sale happens while the merchant has the form open.
    await prisma.variant.update({
      where: { id: black.id },
      data: { stock: { decrement: 2 } },
    });

    const body = form(live);
    body.variants[0] = {
      ...body.variants[0],
      stock: black.stock + 5,
      priceKobo: naira(22_000),
    };
    body.variants.push({
      name: 'Pink',
      sku: `L${tag}-PK`,
      priceKobo: naira(24_500),
      stock: 4,
    } as (typeof body.variants)[number]);
    const saved = (
      await api()
        .put(`/api/v1/merchant/products/${live.id}`)
        .set('Authorization', shop.auth)
        .send({ ...body, lowStockAt: 2 })
        .expect(200)
    ).body as View;

    // Stock: the sale is kept and +5 applied (10 − 2 + 5), immediately and publicly.
    expect(saved.status).toBe('PUBLISHED');
    expect(saved.variants[0].stock).toBe(13);
    const pub = (await publicView(live.id).expect(200)).body as {
      variants: Variant[];
    };
    expect(pub.variants.map((v) => [v.sku, v.priceKobo, v.stock])).toEqual([
      [black.sku, naira(24_500), 13], // old price until approved
      [grey.sku, naira(24_500), 3],
    ]);
    // Content: one pending revision with the new price and the new variant.
    expect(
      saved.pendingRevision!.variants.map((v) => [v.sku, v.priceKobo, v.stock]),
    ).toEqual([
      [black.sku, naira(22_000), 13],
      [grey.sku, naira(24_500), 3],
      [`L${tag}-PK`, naira(24_500), 4],
    ]);
    expect(saved.pendingRevision!.version).toBe(1);

    // Saving the same content again doesn't create new review work.
    const same = (
      await api()
        .put(`/api/v1/merchant/products/${live.id}`)
        .set('Authorization', shop.auth)
        .send({
          ...form(saved),
          variants: saved.pendingRevision!.variants.map((v) => ({
            ...(v.id ? { id: v.id, stockSeen: v.stock } : {}),
            name: v.name,
            sku: v.sku,
            priceKobo: v.priceKobo,
            stock: v.stock,
          })),
        })
        .expect(200)
    ).body as View;
    expect(same.pendingRevision!.version).toBe(1);

    const queued = await review(live.id);
    expect(queued.review).toMatchObject({
      kind: 'edit',
      changed: ['variants'],
    });

    // Reverting every content change withdraws the revision.
    const reverted = (
      await api()
        .put(`/api/v1/merchant/products/${live.id}`)
        .set('Authorization', shop.auth)
        .send(form(saved))
        .expect(200)
    ).body as View;
    expect(reverted.pendingRevision).toBeNull();
    expect(reverted.status).toBe('PUBLISHED');
  });

  it('on approval replaces live content but keeps live stock; removed variants free their SKU', async () => {
    const live = await publish(`P${tag}`);
    const [black, grey] = live.variants;
    const body = form(live);
    body.variants = [
      { ...body.variants[0], priceKobo: naira(21_000) },
      {
        name: 'Pink',
        sku: `P${tag}-PK`,
        priceKobo: naira(24_500),
        stock: 6,
      } as (typeof body.variants)[number],
    ]; // Grey removed
    await api()
      .put(`/api/v1/merchant/products/${live.id}`)
      .set('Authorization', shop.auth)
      .send(body)
      .expect(200);

    // Sales continue during review.
    await prisma.variant.update({
      where: { id: black.id },
      data: { stock: { decrement: 1 } },
    });
    const r = await review(live.id);
    await decide(live.id, 'approve', { version: r.review!.version }).expect(
      200,
    );

    const pub = (await publicView(live.id).expect(200)).body as {
      variants: Variant[];
    };
    expect(pub.variants.map((v) => [v.sku, v.priceKobo, v.stock])).toEqual([
      [black.sku, naira(21_000), 9],
      [`P${tag}-PK`, naira(24_500), 6],
    ]);
    const archived = await prisma.variant.findUniqueOrThrow({
      where: { id: grey.id },
    });
    expect(archived.archivedAt).not.toBeNull();
    // The removed SKU can be used again.
    await api()
      .post('/api/v1/merchant/products')
      .set('Authorization', shop.auth)
      .send({
        name: 'Reuse',
        images: [],
        variants: [{ sku: grey.sku, priceKobo: naira(100) }],
      })
      .expect(201);
    expect(
      await prisma.auditLog.count({
        where: { targetId: live.id, action: 'revision.approved' },
      }),
    ).toBe(1);
  });

  it('leaves the live listing untouched when an edit is rejected', async () => {
    const live = await publish(`J${tag}`);
    await api()
      .put(`/api/v1/merchant/products/${live.id}`)
      .set('Authorization', shop.auth)
      .send(form(live, { name: `Totally Different ${tag}` }))
      .expect(200);
    const r = await review(live.id);
    expect(r.review).toMatchObject({ kind: 'edit', changed: ['name'] });
    await decide(live.id, 'reject', {
      version: r.review!.version,
      note: 'The new title is misleading.',
    }).expect(200);
    const after = await mine(live.id);
    expect(after).toMatchObject({
      status: 'PUBLISHED',
      name: live.name,
      pendingRevision: null,
      revisionRejection: { note: 'The new title is misleading.' },
    });
    expect(
      ((await publicView(live.id).expect(200)).body as { name: string }).name,
    ).toBe(live.name);
  });

  it('adjusts stock without review and never below zero', async () => {
    const live = await publish(`S${tag}`);
    const [black] = live.variants;
    const stockUrl = `/api/v1/merchant/products/${live.id}/stock`;
    const res = (
      await api()
        .post(stockUrl)
        .set('Authorization', shop.auth)
        .send({ adjustments: [{ variantId: black.id, delta: -8 }] })
        .expect(200)
    ).body as View;
    expect(res.variants[0].stock).toBe(2);
    expect(res.stockLevel).toBe('low'); // 2 + 3 ≤ 5
    const tooMany = await api()
      .post(stockUrl)
      .set('Authorization', shop.auth)
      .send({ adjustments: [{ variantId: black.id, delta: -3 }] })
      .expect(409);
    expect((tooMany.body as { code: string }).code).toBe('STOCK_CHANGED');
    expect(
      await prisma.inventoryMovement.count({
        where: {
          variantId: black.id,
          reason: 'MERCHANT_ADJUSTMENT',
          delta: -8,
        },
      }),
    ).toBe(1);
  });

  it('lets an admin take a listing down and a merchant archive and restore', async () => {
    const live = await publish(`T${tag}`);
    await api()
      .post('/api/v1/cart/items')
      .set('Authorization', customerAuth)
      .send({ variantId: live.variants[0].id, qty: 1 })
      .expect(200);
    await api()
      .post(`/api/v1/admin/moderation/products/${live.id}/remove`)
      .set('Authorization', adminAuth)
      .send({ note: 'Counterfeit reports from customers.' })
      .expect(200);
    await publicView(live.id).expect(404);
    expect(await mine(live.id)).toMatchObject({
      status: 'REJECTED',
      moderationNote: 'Counterfeit reports from customers.',
    });
    // Already in a cart: flagged, can't be bought.
    const cart = (
      await api()
        .get('/api/v1/cart')
        .set('Authorization', customerAuth)
        .expect(200)
    ).body as {
      groups: { items: { variantId: string; issue?: { kind: string } }[] }[];
    };
    const line = cart.groups
      .flatMap((g) => g.items)
      .find((i) => i.variantId === live.variants[0].id);
    expect(line?.issue?.kind).toBe('unavailable');

    const archived = (
      await api()
        .post(`/api/v1/merchant/products/${live.id}/archive`)
        .set('Authorization', shop.auth)
        .expect(200)
    ).body as View;
    expect(archived.status).toBe('ARCHIVED');
    await api()
      .put(`/api/v1/merchant/products/${live.id}`)
      .set('Authorization', shop.auth)
      .send(form(live))
      .expect(409);
    const restored = (
      await api()
        .post(`/api/v1/merchant/products/${live.id}/restore`)
        .set('Authorization', shop.auth)
        .expect(200)
    ).body as View;
    expect(restored.status).toBe('DRAFT');
    expect(
      await prisma.auditLog.count({
        where: { targetId: live.id, action: 'listing.removed' },
      }),
    ).toBe(1);
  });
});
