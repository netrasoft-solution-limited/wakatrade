import type { Prisma } from '@prisma/client';

/** Placeholder used only when no rule matches (PRD §11.4: rates not yet agreed). */
export const FALLBACK_COMMISSION_BPS = 800;

type Tx = Prisma.TransactionClient;

/**
 * Commission rate in force now: a merchant-specific rule beats a category rule.
 * The result is snapshotted onto each order item.
 */
export async function commissionRates(
  tx: Tx,
  merchantIds: string[],
  categoryIds: string[],
  at = new Date(),
) {
  const rules = await tx.commissionRule.findMany({
    where: {
      effectiveFrom: { lte: at },
      OR: [{ effectiveTo: null }, { effectiveTo: { gt: at } }],
      AND: [
        {
          OR: [
            { merchantId: { in: merchantIds } },
            { categoryId: { in: categoryIds } },
          ],
        },
      ],
    },
    orderBy: { effectiveFrom: 'desc' },
  });
  return (merchantId: string, categoryId: string | null) =>
    rules.find((r) => r.merchantId === merchantId)?.rateBps ??
    rules.find((r) => r.merchantId === null && r.categoryId === categoryId)
      ?.rateBps ??
    FALLBACK_COMMISSION_BPS;
}

/** Commission in kobo, rounded half up. */
export const commissionKobo = (lineKobo: bigint, bps: number) =>
  (lineKobo * BigInt(bps) + 5_000n) / 10_000n;
