import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomToken } from '../common/crypto';
import type { Content } from './product-input';

type Tx = Prisma.TransactionClient;

export const productInclude = {
  merchant: { select: { id: true, slug: true, name: true, status: true } },
  category: { select: { id: true, slug: true, name: true } },
  images: { orderBy: { position: 'asc' } },
  variants: { where: { archivedAt: null }, orderBy: { position: 'asc' } },
  revisions: { orderBy: { submittedAt: 'desc' }, take: 5 },
} satisfies Prisma.ProductInclude;
export type ProductFull = Prisma.ProductGetPayload<{
  include: typeof productInclude;
}>;

/** The live, moderated content of a listing. */
export const liveContent = (p: ProductFull): Content => ({
  name: p.name,
  description: p.description,
  categoryId: p.categoryId,
  images: p.images.map((i) => i.url),
  variants: p.variants.map((v) => ({
    id: v.id,
    name: v.name,
    sku: v.sku,
    priceKobo: v.priceKobo,
  })),
});

export const lockProduct = (tx: Tx, id: string) =>
  tx.$queryRaw`SELECT id FROM "Product" WHERE id = ${id}::uuid FOR UPDATE`;

/**
 * Changes stock by `delta` atomically; refuses to go below zero. Recorded as an
 * inventory movement by the user (PRD §10.3: adjustments are traceable).
 */
export async function adjustStock(
  tx: Tx,
  variantId: string,
  delta: number,
  actorUserId: string | null,
) {
  if (delta === 0) return;
  const { count } = await tx.variant.updateMany({
    where: {
      id: variantId,
      archivedAt: null,
      ...(delta < 0 ? { stock: { gte: -delta } } : {}),
    },
    data: { stock: { increment: delta } },
  });
  if (!count)
    throw new ConflictException({
      code: 'STOCK_CHANGED',
      message:
        'Stock changed while you were editing (units may have sold). Reload and try again.',
    });
  await tx.inventoryMovement.create({
    data: {
      variantId,
      delta,
      reason: 'MERCHANT_ADJUSTMENT',
      refType: 'Product',
      actorUserId,
    },
  });
}

/**
 * Writes content to the live tables: product fields, images (replaced) and
 * variants (kept, renamed, re-priced, added, removed). Removed variants are
 * archived, not deleted, because orders refer to them; their SKU gets a suffix
 * so the merchant can reuse it. New variants open with their `stock`.
 */
export async function writeContent(
  tx: Tx,
  p: ProductFull,
  c: Content,
  actorUserId: string | null,
) {
  const live = new Map(p.variants.map((v) => [v.id, v]));
  for (const v of c.variants)
    if (v.id && !live.has(v.id))
      throw new ConflictException({
        code: 'UNKNOWN_VARIANT',
        message: 'A variant was removed meanwhile. Reload and try again.',
      });

  await tx.product.update({
    where: { id: p.id },
    data: {
      name: c.name,
      description: c.description,
      categoryId: c.categoryId,
      contentVersion: { increment: 1 },
    },
  });
  await tx.productImage.deleteMany({ where: { productId: p.id } });
  if (c.images.length)
    await tx.productImage.createMany({
      data: c.images.map((url, position) => ({
        productId: p.id,
        url,
        position,
      })),
    });

  const keep = new Set(c.variants.map((v) => v.id).filter(Boolean));
  const now = new Date();
  for (const v of p.variants)
    if (!keep.has(v.id))
      await tx.variant.update({
        where: { id: v.id },
        data: { archivedAt: now, sku: `${v.sku}~${randomToken(4)}` },
      });
  // Park changed SKUs first so variants can swap SKUs without a unique clash.
  for (const v of c.variants)
    if (v.id && live.get(v.id)!.sku !== v.sku)
      await tx.variant.update({
        where: { id: v.id },
        data: { sku: `~${v.id}` },
      });

  try {
    for (const [position, v] of c.variants.entries()) {
      if (v.id) {
        await tx.variant.update({
          where: { id: v.id },
          data: { name: v.name, sku: v.sku, priceKobo: v.priceKobo, position },
        });
      } else {
        const created = await tx.variant.create({
          data: {
            productId: p.id,
            merchantId: p.merchantId,
            name: v.name,
            sku: v.sku,
            priceKobo: v.priceKobo,
            stock: v.stock ?? 0,
            position,
          },
        });
        if (created.stock > 0)
          await tx.inventoryMovement.create({
            data: {
              variantId: created.id,
              delta: created.stock,
              reason: 'MERCHANT_ADJUSTMENT',
              refType: 'Product',
              refId: p.id,
              actorUserId,
            },
          });
      }
    }
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
      throw new ConflictException({
        code: 'SKU_TAKEN',
        message:
          'One of these SKUs is already used by another product in this store.',
      });
    throw e;
  }
}

/** SKUs in `c` that another product of the same store already uses. */
export async function skusTakenElsewhere(
  tx: Tx,
  merchantId: string,
  productId: string | null,
  c: Content,
) {
  const rows = await tx.variant.findMany({
    where: {
      merchantId,
      archivedAt: null,
      sku: { in: c.variants.map((v) => v.sku) },
      ...(productId ? { productId: { not: productId } } : {}),
    },
    select: { sku: true },
  });
  return new Set(rows.map((r) => r.sku));
}
