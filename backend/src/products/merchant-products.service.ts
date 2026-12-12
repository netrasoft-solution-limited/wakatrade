import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma, ProductStatus } from '@prisma/client';
import type { AuthUser } from '../auth/session.service';
import { storeFor } from '../auth/store-access';
import { kobo } from '../common/money';
import { PrismaService } from '../prisma/prisma.service';
import {
  fromJson,
  normalise,
  sameContent,
  toJson,
  UPLOADED_IMAGE,
  validateContent,
  type Content,
  type FieldErrors,
  type ProductInput,
  type StockAdjustment,
} from './product-input';
import {
  adjustStock,
  liveContent,
  lockProduct,
  productInclude,
  skusTakenElsewhere,
  writeContent,
  type ProductFull,
} from './product-writer';

type Tx = Prisma.TransactionClient;
type Category = { id: string; slug: string; name: string };

const fieldError = (errors: FieldErrors) =>
  new BadRequestException({
    code: 'VALIDATION',
    message: `Fix ${Object.keys(errors).length === 1 ? '1 problem' : `${Object.keys(errors).length} problems`} before saving.`,
    errors,
  });

export const stockLevel = (total: number, lowAt: number) =>
  total === 0 ? 'out' : total <= lowAt ? 'low' : 'in';

/** Merchant (and admin) view of a listing: live content plus any pending edit. */
export function productView(p: ProductFull, categories: Category[]) {
  const cat = (id: string | null) => {
    const c = categories.find((x) => x.id === id);
    return c ? { slug: c.slug, name: c.name } : null;
  };
  const pending = p.revisions.find((r) => r.status === 'PENDING');
  const lastDecided = p.revisions.find(
    (r) => r.status !== 'PENDING' && r.status !== 'WITHDRAWN',
  );
  const total = p.variants.reduce((s, v) => s + v.stock, 0);
  const content = pending ? fromJson(pending.content) : null;
  return {
    id: p.id,
    status: p.status,
    store: { slug: p.merchant.slug, name: p.merchant.name },
    name: p.name,
    description: p.description,
    category: p.category
      ? { slug: p.category.slug, name: p.category.name }
      : null,
    images: p.images.map((i) => i.url),
    variants: p.variants.map((v) => ({
      id: v.id,
      name: v.name,
      sku: v.sku,
      priceKobo: kobo(v.priceKobo),
      stock: v.stock,
    })),
    totalStock: total,
    lowStockAt: p.lowStockAt,
    stockLevel: stockLevel(total, p.lowStockAt),
    soldCount: p.soldCount,
    moderationNote: p.moderationNote,
    submittedAt: p.submittedAt,
    updatedAt: p.updatedAt,
    contentVersion: p.contentVersion,
    pendingRevision:
      pending && content
        ? {
            id: pending.id,
            version: pending.version,
            submittedAt: pending.submittedAt,
            updatedAt: pending.updatedAt,
            name: content.name,
            description: content.description,
            category: cat(content.categoryId),
            images: content.images,
            variants: content.variants.map((v) => ({
              id: v.id ?? null,
              name: v.name,
              sku: v.sku,
              priceKobo: kobo(v.priceKobo),
              // Live variants show live stock; new ones the stock they'll open with.
              stock: v.id
                ? (p.variants.find((x) => x.id === v.id)?.stock ?? 0)
                : (v.stock ?? 0),
            })),
          }
        : null,
    // The last edit was turned down and nothing newer is waiting (PRD §8.3).
    revisionRejection:
      !pending && lastDecided?.status === 'REJECTED'
        ? { note: lastDecided.note, at: lastDecided.decidedAt }
        : null,
  };
}

/**
 * Seller Centre listings (PRD §8.3). Drafts and listings not yet live are
 * edited in place. A live listing's stock changes immediately, while content
 * changes go into one pending revision that customers don't see until approved.
 */
@Injectable()
export class MerchantProductsService {
  private readonly logger = new Logger(MerchantProductsService.name);

  constructor(private readonly prisma: PrismaService) {}

  private categories() {
    return this.prisma.category.findMany({
      select: { id: true, slug: true, name: true },
    });
  }

  private async categoryId(slug?: string) {
    if (!slug) return null;
    const c = await this.prisma.category.findUnique({ where: { slug } });
    if (!c) throw fieldError({ category: 'Choose a category from the list.' });
    return c.id;
  }

  /** A product of one of the user's stores; 404 otherwise. */
  private async owned(user: AuthUser, id: string) {
    const p = await this.prisma.product.findFirst({
      where: { id, merchant: { members: { some: { userId: user.id } } } },
      include: productInclude,
    });
    if (!p) throw new NotFoundException('Product not found');
    return p;
  }

  private async reload(id: string) {
    const [p, cats] = await Promise.all([
      this.prisma.product.findUniqueOrThrow({
        where: { id },
        include: productInclude,
      }),
      this.categories(),
    ]);
    return productView(p, cats);
  }

  async list(
    user: AuthUser,
    q: {
      store?: string;
      status?: ProductStatus;
      q?: string;
      page: number;
      pageSize: number;
    },
  ) {
    const store = await storeFor(this.prisma, user, q.store);
    const where: Prisma.ProductWhereInput = {
      merchantId: store.id,
      ...(q.status ? { status: q.status } : { status: { not: 'ARCHIVED' } }),
      ...(q.q
        ? {
            OR: [
              { name: { contains: q.q, mode: 'insensitive' } },
              {
                variants: {
                  some: {
                    sku: { contains: q.q.toUpperCase() },
                    archivedAt: null,
                  },
                },
              },
            ],
          }
        : {}),
    };
    const [rows, total, groups, cats] = await Promise.all([
      this.prisma.product.findMany({
        where,
        orderBy: { updatedAt: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: productInclude,
      }),
      this.prisma.product.count({ where }),
      this.prisma.product.groupBy({
        by: ['status'],
        where: { merchantId: store.id },
        _count: true,
      }),
      this.categories(),
    ]);
    return {
      store: { slug: store.slug, name: store.name, status: store.status },
      counts: Object.fromEntries(groups.map((g) => [g.status, g._count])),
      awaitingReview: rows.filter((p) =>
        p.revisions.some((r) => r.status === 'PENDING'),
      ).length,
      page: q.page,
      pageSize: q.pageSize,
      total,
      // Full listing views: the Seller Centre filters, sorts and edits from them.
      items: rows.map((p) => productView(p, cats)),
    };
  }

  async detail(user: AuthUser, id: string) {
    const p = await this.owned(user, id);
    return productView(p, await this.categories());
  }

  async create(
    user: AuthUser,
    storeSlug: string | undefined,
    input: ProductInput,
  ) {
    const store = await storeFor(this.prisma, user, storeSlug);
    const c = normalise(input, await this.categoryId(input.category));
    if (input.variants.some((v) => v.id))
      throw new BadRequestException(
        'New products can’t refer to existing variants',
      );
    const submit = !!input.submit;
    if (submit) this.requireApproved(store.status);

    const id = await this.prisma.$transaction(async (tx) => {
      // Inside the transaction, so the photos it uses stay locked until saved.
      await this.check(c, submit, store.id, null, tx);
      const product = await tx.product.create({
        data: {
          merchantId: store.id,
          categoryId: c.categoryId,
          name: c.name,
          description: c.description,
          lowStockAt: input.lowStockAt ?? 5,
          status: submit ? 'PENDING_REVIEW' : 'DRAFT',
          submittedAt: submit ? new Date() : null,
        },
      });
      const full = await tx.product.findUniqueOrThrow({
        where: { id: product.id },
        include: productInclude,
      });
      // New variants open with the stock entered (see normalise).
      await writeContent(tx, full, c, user.id);
      await tx.product.update({
        where: { id: product.id },
        data: { contentVersion: 1 },
      });
      return product.id;
    });
    return this.reload(id);
  }

  async update(user: AuthUser, id: string, input: ProductInput) {
    const found = await this.owned(user, id);
    if (found.status === 'ARCHIVED')
      throw new ConflictException({
        code: 'ARCHIVED',
        message: 'Restore this listing before editing it.',
      });
    const c = normalise(input, await this.categoryId(input.category));

    await this.prisma.$transaction(async (tx) => {
      await lockProduct(tx, id);
      const p = await tx.product.findUniqueOrThrow({
        where: { id },
        include: productInclude,
      });
      if (p.status === 'PUBLISHED') await this.editLive(tx, user, p, c, input);
      else await this.editUnpublished(tx, user, p, c, input);
    });
    return this.reload(id);
  }

  /** Live listing: stock now; content into a pending revision (PRD §8.3). */
  private async editLive(
    tx: Tx,
    user: AuthUser,
    p: ProductFull,
    c: Content,
    input: ProductInput,
  ) {
    await this.check(c, true, p.merchantId, p.id, tx);
    const liveIds = new Set(p.variants.map((v) => v.id));
    if (c.variants.some((v) => v.id && !liveIds.has(v.id)))
      throw new ConflictException({
        code: 'UNKNOWN_VARIANT',
        message: 'A variant was removed meanwhile. Reload and try again.',
      });
    await this.applyStockInputs(tx, user, p, input);
    if (input.lowStockAt !== undefined && input.lowStockAt !== p.lowStockAt)
      await tx.product.update({
        where: { id: p.id },
        data: { lowStockAt: input.lowStockAt },
      });

    const pending = await tx.productRevision.findFirst({
      where: { productId: p.id, status: 'PENDING' },
    });
    if (sameContent(c, liveContent(p))) {
      // Every content change was reverted: nothing left to review.
      if (pending)
        await tx.productRevision.update({
          where: { id: pending.id },
          data: { status: 'WITHDRAWN', decidedAt: new Date() },
        });
      return;
    }
    const content = toJson(c);
    if (pending) {
      if (!sameContent(c, fromJson(pending.content)))
        await tx.productRevision.update({
          where: { id: pending.id },
          data: { content, version: { increment: 1 } },
        });
    } else {
      await tx.productRevision.create({
        data: { productId: p.id, content },
      });
    }
  }

  /** Draft, rejected or waiting for its first review: edited in place. */
  private async editUnpublished(
    tx: Tx,
    user: AuthUser,
    p: ProductFull,
    c: Content,
    input: ProductInput,
  ) {
    const inReview = p.status === 'PENDING_REVIEW';
    const submit = !!input.submit || inReview;
    await this.check(c, submit, p.merchantId, p.id, tx);
    if (input.submit) this.requireApproved(p.merchant.status);

    await this.applyStockInputs(tx, user, p, input);
    const changed = !sameContent(c, liveContent(p));
    if (changed) await writeContent(tx, p, c, user.id);
    await tx.product.update({
      where: { id: p.id },
      data: {
        lowStockAt: input.lowStockAt ?? p.lowStockAt,
        ...(input.submit && !inReview
          ? {
              status: 'PENDING_REVIEW',
              submittedAt: new Date(),
              // Resubmitting clears the old moderation feedback.
              moderationNote: null,
            }
          : inReview
            ? {}
            : { status: 'DRAFT' }),
      },
    });
  }

  /** Stock typed into the form for existing variants, applied as a difference. */
  private async applyStockInputs(
    tx: Tx,
    user: AuthUser,
    p: ProductFull,
    input: ProductInput,
  ) {
    for (const v of input.variants) {
      if (!v.id || v.stock === undefined) continue;
      const live = p.variants.find((x) => x.id === v.id);
      if (!live) continue; // reported by writeContent / the revision
      const delta = v.stock - (v.stockSeen ?? live.stock);
      await adjustStock(tx, v.id, delta, user.id);
    }
  }

  /** Quick stock change from the product list; never needs review. */
  async adjust(user: AuthUser, id: string, adjustments: StockAdjustment[]) {
    const p = await this.owned(user, id);
    if (p.status === 'ARCHIVED')
      throw new ConflictException({
        code: 'ARCHIVED',
        message: 'This listing is archived.',
      });
    const ids = new Set(p.variants.map((v) => v.id));
    if (adjustments.some((a) => !ids.has(a.variantId)))
      throw new NotFoundException('Variant not found');
    await this.prisma.$transaction(async (tx) => {
      for (const a of adjustments)
        await adjustStock(tx, a.variantId, a.delta, user.id);
    });
    return this.reload(id);
  }

  /** Submit a draft or rejected listing as it is. */
  async submit(user: AuthUser, id: string) {
    const p = await this.owned(user, id);
    if (p.status === 'PENDING_REVIEW') return this.reload(id);
    if (p.status !== 'DRAFT' && p.status !== 'REJECTED')
      throw new ConflictException({
        code: 'INVALID_STATUS',
        message: 'Only drafts and rejected listings can be submitted.',
      });
    this.requireApproved(p.merchant.status);
    const errors = validateContent(liveContent(p), true);
    if (Object.keys(errors).length) throw fieldError(errors);
    await this.prisma.product.updateMany({
      where: { id, status: p.status },
      data: {
        status: 'PENDING_REVIEW',
        submittedAt: new Date(),
        moderationNote: null,
      },
    });
    return this.reload(id);
  }

  async withdrawRevision(user: AuthUser, id: string) {
    await this.owned(user, id);
    await this.prisma.productRevision.updateMany({
      where: { productId: id, status: 'PENDING' },
      data: { status: 'WITHDRAWN', decidedAt: new Date() },
    });
    return this.reload(id);
  }

  async archive(user: AuthUser, id: string) {
    const p = await this.owned(user, id);
    if (p.status !== 'ARCHIVED')
      await this.prisma.$transaction([
        this.prisma.product.update({
          where: { id },
          data: { status: 'ARCHIVED' },
        }),
        this.prisma.productRevision.updateMany({
          where: { productId: id, status: 'PENDING' },
          data: { status: 'WITHDRAWN', decidedAt: new Date() },
        }),
      ]);
    return this.reload(id);
  }

  /** Back to draft: it must be reviewed again before customers see it. */
  async restore(user: AuthUser, id: string) {
    await this.owned(user, id);
    await this.prisma.product.updateMany({
      where: { id, status: 'ARCHIVED' },
      data: { status: 'DRAFT' },
    });
    return this.reload(id);
  }

  private requireApproved(status: string) {
    if (status !== 'APPROVED')
      throw new ConflictException({
        code: 'STORE_NOT_APPROVED',
        message:
          'Your store must be verified before listings can be submitted. You can keep saving drafts.',
      });
  }

  private async check(
    c: Content,
    full: boolean,
    merchantId: string,
    productId: string | null,
    tx: Tx = this.prisma,
  ) {
    const errors = validateContent(c, full);
    const taken = await skusTakenElsewhere(tx, merchantId, productId, c);
    c.variants.forEach((v, i) => {
      if (taken.has(v.sku) && !errors[`variants[${i}].sku`])
        errors[`variants[${i}].sku`] =
          `SKU ${v.sku} is already used by another product in your store.`;
    });
    // Uploaded photos must be this store's own uploads.
    const uploaded = c.images.filter((u) => UPLOADED_IMAGE.test(u));
    if (uploaded.length) {
      // FOR SHARE: the unused-upload cleanup can't take these photos while
      // this save is in progress, and won't once it's saved (they're in use).
      const own = new Set(
        (
          await tx.$queryRaw<{ url: string }[]>`
            SELECT url FROM "Upload"
            WHERE "merchantId" = ${merchantId}::uuid AND url = ANY(${uploaded}::text[])
              AND "deletedAt" IS NULL
            FOR SHARE`
        ).map((u) => u.url),
      );
      c.images.forEach((u, i) => {
        if (UPLOADED_IMAGE.test(u) && !own.has(u) && !errors[`images[${i}]`]) {
          errors[`images[${i}]`] = 'Upload this photo again from your device.';
          this.logger.warn(
            `Listing photo refused for store ${merchantId}: not one of its uploads (${u.slice(0, 200)})`,
          );
        }
      });
    }
    if (Object.keys(errors).length) throw fieldError(errors);
  }
}
