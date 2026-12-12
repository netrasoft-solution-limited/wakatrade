import type { Prisma } from '@prisma/client';

/**
 * Last resort if no rule at all is in force. The platform default is a rule
 * (no store, no category) that admins set in Admin → Commission.
 */
export const FALLBACK_COMMISSION_BPS = 800;

type Tx = Prisma.TransactionClient;

/**
 * Commission rate in force now: a store rule beats a category rule, which beats
 * the platform default. The result is snapshotted onto each order item.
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
            { merchantId: null, categoryId: null },
          ],
        },
      ],
    },
    orderBy: { effectiveFrom: 'desc' },
  });
  return (merchantId: string, categoryId: string | null) =>
    rules.find((r) => r.merchantId === merchantId)?.rateBps ??
    (categoryId
      ? rules.find((r) => r.merchantId === null && r.categoryId === categoryId)
          ?.rateBps
      : undefined) ??
    rules.find((r) => r.merchantId === null && r.categoryId === null)
      ?.rateBps ??
    FALLBACK_COMMISSION_BPS;
}

/** Commission in kobo, rounded half up. */
export const commissionKobo = (lineKobo: bigint, bps: number) =>
  (lineKobo * BigInt(bps) + 5_000n) / 10_000n;
