import { ConflictException, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { CheckoutPlan } from '../checkout/checkout.plan';
import { naira } from '../common/money';
import { PrismaService } from '../prisma/prisma.service';
import { describe, evaluate, isLive, type PromoRule } from './promotion-rules';

export type PromoStatus = {
  code: string;
  applied: boolean;
  /** Why it didn't apply, in words for the customer. */
  message: string | null;
  store: string | null;
  /** Not applied only because the store's automatic offer saves the customer as much or more. */
  betterOffer: boolean;
} | null;

type Tx = Prisma.TransactionClient;

export const normaliseCode = (code: string) => code.trim().toUpperCase();

/**
 * Applies store-funded promotions to a checkout plan (PRD §10.4). Each store's
 * group gets at most one: the customer's code if it is for that store and
 * applies, otherwise the best automatic promotion. Limits are checked again,
 * under lock, when the order is placed.
 */
@Injectable()
export class PromotionsService {
  constructor(private readonly prisma: PrismaService) {}

  async apply(
    plan: CheckoutPlan,
    rawCode: string | undefined,
    customerId: string | null,
    now = new Date(),
  ): Promise<PromoStatus> {
    const code = rawCode?.trim() ? normaliseCode(rawCode) : null;
    const merchantIds = plan.groups.map((g) => g.merchant.id);
    const promos = await this.prisma.promotion.findMany({
      where: {
        OR: [
          {
            merchantId: { in: merchantIds },
            code: null,
            active: true,
            startsAt: { lte: now },
            OR: [{ endsAt: null }, { endsAt: { gt: now } }],
          },
          ...(code ? [{ code }] : []),
        ],
      },
      include: { merchant: { select: { name: true } } },
    });
    const used = customerId
      ? await this.usedBy(
          this.prisma,
          customerId,
          promos.map((p) => p.id),
        )
      : new Map<string, number>();
    const codePromo = code ? promos.find((p) => p.code === code) : undefined;
    let status: PromoStatus = code
      ? {
          code,
          applied: false,
          message: codePromo ? null : 'That code isn’t valid.',
          store: codePromo?.merchant.name ?? null,
          betterOffer: false,
        }
      : null;

    for (const g of plan.groups) {
      const input = {
        storeName: g.merchant.name,
        itemsKobo: g.itemsKobo,
        deliveryFeeKobo: g.deliveryFeeKobo,
        method: g.method,
      };
      // The store's best automatic offer for this part of the order.
      let auto: { p: PromoRule; discount: bigint } | null = null;
      for (const p of promos.filter(
        (x) =>
          x.code === null && x.merchantId === g.merchant.id && isLive(x, now),
      )) {
        const r = evaluate(p, input, now, used.get(p.id) ?? 0);
        if (r.ok && (!auto || r.discountKobo > auto.discount))
          auto = { p, discount: r.discountKobo };
      }
      let chosen = auto;

      if (codePromo && codePromo.merchantId === g.merchant.id) {
        const r = evaluate(codePromo, input, now, used.get(codePromo.id) ?? 0);
        // One promotion per store: the customer gets whichever saves more. On a tie
        // the automatic one is used, so a limited code isn't spent for nothing.
        const autoWins = r.ok && !!auto && auto.discount >= r.discountKobo;
        if (r.ok && !autoWins)
          chosen = { p: codePromo, discount: r.discountKobo };
        if (status)
          status = {
            ...status,
            applied: r.ok && !autoWins,
            betterOffer: autoWins,
            message: !r.ok
              ? r.reason
              : autoWins
                ? `${g.merchant.name}’s automatic offer (${describe(auto!.p)}) already saves you ${naira(auto!.discount)}${auto!.discount > r.discountKobo ? ', more than this code' : ''}, so we’ve used that and kept your code for another time.`
                : null,
          };
      }

      g.discountKobo = chosen?.discount ?? 0n;
      g.promotion = chosen
        ? {
            id: chosen.p.id,
            name: chosen.p.name,
            code: chosen.p.code,
            type: chosen.p.type,
            label: describe(chosen.p),
          }
        : null;
    }

    if (status && codePromo && !merchantIds.includes(codePromo.merchantId))
      status = {
        ...status,
        message: `That code is for ${codePromo.merchant.name}. Add something from ${codePromo.merchant.name} to use it.`,
      };

    plan.discountKobo = plan.groups.reduce((s, g) => s + g.discountKobo, 0n);
    plan.grandKobo = plan.itemsKobo + plan.deliveryKobo - plan.discountKobo;
    return status;
  }

  /**
   * Inside the order transaction: lock the promotions being used, re-check the
   * limits against everyone's latest orders, and take one use each. Throws if
   * one has just run out, so the customer sees the new total before paying.
   */
  async claim(tx: Tx, plan: CheckoutPlan, customerId: string) {
    const ids = [
      ...new Set(
        plan.groups.map((g) => g.promotion?.id).filter((x): x is string => !!x),
      ),
    ];
    if (!ids.length) return;
    await tx.$queryRaw`SELECT id FROM "Promotion" WHERE id = ANY(${ids}::uuid[]) FOR UPDATE`;
    const promos = await tx.promotion.findMany({ where: { id: { in: ids } } });
    const used = await this.usedBy(tx, customerId, ids);
    for (const p of promos) {
      const uses = plan.groups.filter((g) => g.promotion?.id === p.id).length;
      const now = new Date();
      const out =
        !isLive(p, now) ||
        (p.totalLimit !== null && p.usedCount + uses > p.totalLimit) ||
        (p.perCustomerLimit !== null &&
          (used.get(p.id) ?? 0) + uses > p.perCustomerLimit);
      if (out)
        throw new ConflictException({
          code: 'PROMO_NO_LONGER_AVAILABLE',
          message: `The promotion “${p.name}” is no longer available. Review your new total before ordering.`,
        });
      await tx.promotion.update({
        where: { id: p.id },
        data: { usedCount: { increment: uses } },
      });
    }
  }

  /** Gives back the uses held by an order that was never paid. */
  async release(tx: Tx, orderId: string) {
    const held = await tx.promotionRedemption.findMany({
      where: { orderId, releasedAt: null },
    });
    for (const r of held) {
      await tx.promotionRedemption.update({
        where: { id: r.id },
        data: { releasedAt: new Date() },
      });
      await tx.promotion.updateMany({
        where: { id: r.promotionId, usedCount: { gt: 0 } },
        data: { usedCount: { decrement: 1 } },
      });
    }
  }

  private async usedBy(
    db: Tx | PrismaService,
    customerId: string,
    promotionIds: string[],
  ) {
    if (!promotionIds.length) return new Map<string, number>();
    const rows = await db.promotionRedemption.groupBy({
      by: ['promotionId'],
      where: {
        customerId,
        promotionId: { in: promotionIds },
        releasedAt: null,
      },
      _count: true,
    });
    return new Map(rows.map((r) => [r.promotionId, r._count]));
  }
}
