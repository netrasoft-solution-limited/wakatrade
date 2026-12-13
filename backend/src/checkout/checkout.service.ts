import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma, type PaymentMethod } from '@prisma/client';
import { CartService, lineIssue } from '../cart/cart.service';
import { kobo } from '../common/money';
import { orderRef, subOrderRef } from '../common/refs';
import { PrismaService } from '../prisma/prisma.service';
import { buildPlan, planView, type MethodChoice } from './checkout.plan';
import { commissionKobo, commissionRates } from './commission';
import { allocate } from '../promotions/promotion-rules';
import { normaliseNgMobile } from '../common/phone';
import { PromotionsService } from '../promotions/promotions.service';

/** How long stock is held while the customer pays (PRD §10.3, proposed defaults). */
export const HOLD_MINUTES: Record<PaymentMethod, number> = {
  CARD: 30,
  TRANSFER: 60,
  USSD: 30,
};

export type PlaceOrderInput = {
  idempotencyKey: string;
  contactName: string;
  address: {
    state: string;
    area: string;
    line?: string;
    instructions?: string;
  };
  methods?: MethodChoice;
  paymentMethod: PaymentMethod;
  whatsappUpdates: boolean;
  /** The total the customer saw and confirmed. */
  expectedTotalKobo: number;
  channel?: 'WEB' | 'WHATSAPP';
  /** Delivery phone, any Nigerian format; defaults to the account's number. */
  contactPhone?: string;
  /** A promotion code the customer entered at checkout. */
  promoCode?: string;
};

export const orderInclude = {
  merchantOrders: {
    orderBy: { ref: 'asc' },
    include: {
      merchant: true,
      items: { orderBy: { productName: 'asc' } },
      refunds: { orderBy: { createdAt: 'asc' } },
    },
  },
  refunds: {
    where: { merchantOrderId: null },
    orderBy: { createdAt: 'asc' },
  },
} satisfies Prisma.OrderInclude;

type OrderWithParts = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;

@Injectable()
export class CheckoutService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly carts: CartService,
    private readonly promotions: PromotionsService,
  ) {}

  private async plan(
    cartId: string | null,
    state: string,
    methods?: MethodChoice,
    promo: { code?: string; customerId: string | null } = { customerId: null },
  ) {
    const lines = cartId ? await this.carts.lines(cartId) : [];
    const merchantIds = [
      ...new Set(lines.map((l) => l.variant.product.merchantId)),
    ];
    const rates = await this.prisma.deliveryRate.findMany({
      where: { merchantId: { in: merchantIds } },
    });
    const byMerchant = new Map<string, typeof rates>();
    for (const r of rates)
      byMerchant.set(r.merchantId, [
        ...(byMerchant.get(r.merchantId) ?? []),
        r,
      ]);
    const plan = buildPlan(lines, byMerchant, state, methods);
    const promoStatus = await this.promotions.apply(
      plan,
      promo.code,
      promo.customerId,
    );
    return { lines, plan, promoStatus };
  }

  async quote(
    cartId: string | null,
    state: string,
    methods?: MethodChoice,
    promoCode?: string,
    customerId: string | null = null,
  ) {
    const { lines, plan, promoStatus } = await this.plan(
      cartId,
      state,
      methods,
      { code: promoCode, customerId },
    );
    const cartChanged = lines.some((l) => lineIssue(l));
    const view = planView(plan, state);
    return {
      ...view,
      promo: promoStatus,
      cartChanged,
      canPlaceOrder: view.canPlaceOrder && !cartChanged,
    };
  }

  /**
   * Creates the parent order and one sub-order per merchant, reserving stock in the
   * same transaction (PRD §10.1, §10.3). Safe to retry with the same idempotency key.
   */
  async placeOrder(
    userId: string,
    cartId: string | null,
    input: PlaceOrderInput,
  ) {
    const existing = await this.prisma.order.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
      include: orderInclude,
    });
    if (existing) {
      if (existing.customerId !== userId)
        throw new ConflictException('This request id was already used');
      return { order: this.view(existing), replayed: true };
    }

    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
    });
    // Customers sign in with email; the delivery phone is given at checkout
    // (WhatsApp orders use the number they're chatting from).
    const contactPhone = input.contactPhone
      ? normaliseNgMobile(input.contactPhone)
      : user.phone;
    if (!contactPhone)
      throw new BadRequestException({
        code: 'PHONE_REQUIRED',
        message:
          'Enter a Nigerian mobile number for delivery, such as 0803 555 0142.',
      });

    const { lines, plan, promoStatus } = await this.plan(
      cartId,
      input.address.state,
      input.methods,
      { code: input.promoCode, customerId: userId },
    );
    if (promoStatus && !promoStatus.applied)
      throw new UnprocessableEntityException({
        code: 'PROMO_NOT_APPLICABLE',
        message:
          promoStatus.message ?? 'That code can’t be used on this order.',
      });
    if (!lines.length) throw new BadRequestException('Your cart is empty');
    if (lines.some((l) => lineIssue(l))) {
      throw new ConflictException({
        code: 'CART_CHANGED',
        message:
          'Some items in your cart changed. Review them before ordering.',
      });
    }
    if (plan.problems.length) {
      throw new UnprocessableEntityException({
        code: 'DELIVERY_UNAVAILABLE',
        message: plan.problems.join(' '),
        problems: plan.problems,
      });
    }
    if (
      plan.groups.some((g) => g.method === 'DELIVERY') &&
      !input.address.line?.trim()
    ) {
      throw new UnprocessableEntityException({
        code: 'ADDRESS_REQUIRED',
        message: 'Enter your street address for delivery.',
      });
    }
    if (BigInt(input.expectedTotalKobo) !== plan.grandKobo) {
      throw new ConflictException({
        code: 'TOTAL_CHANGED',
        message:
          'The total has changed. Review the new total before placing your order.',
        quote: planView(plan, input.address.state),
      });
    }

    const holdUntil = new Date(
      Date.now() + HOLD_MINUTES[input.paymentMethod] * 60_000,
    );

    for (let attempt = 0; attempt < 3; attempt++) {
      const ref = orderRef();
      try {
        const order = await this.prisma.$transaction(async (tx) => {
          // Reserve stock first. The conditional update is atomic per row, and the
          // stock >= 0 check constraint is a final guard against overselling.
          for (const l of lines) {
            const { count } = await tx.variant.updateMany({
              where: {
                id: l.variantId,
                archivedAt: null,
                stock: { gte: l.qty },
              },
              data: { stock: { decrement: l.qty } },
            });
            if (count === 0) {
              throw new ConflictException({
                code: 'OUT_OF_STOCK',
                message: `“${l.variant.product.name}” sold out while you were checking out.`,
                variantId: l.variantId,
              });
            }
          }

          const rateFor = await commissionRates(
            tx,
            plan.groups.map((g) => g.merchant.id),
            [
              ...new Set(
                lines
                  .map((l) => l.variant.product.categoryId)
                  .filter((c): c is string => !!c),
              ),
            ],
          );

          // Take the promotion uses under lock; fails if one has just run out.
          await this.promotions.claim(tx, plan, userId);

          const created = await tx.order.create({
            data: {
              ref,
              channel: input.channel ?? 'WEB',
              customerId: userId,
              contactName: input.contactName.trim(),
              contactPhone,
              whatsappUpdates: input.whatsappUpdates,
              addressState: input.address.state,
              addressArea: input.address.area.trim(),
              addressLine: input.address.line?.trim() ?? '',
              instructions: input.address.instructions?.trim() ?? '',
              paymentMethod: input.paymentMethod,
              holdUntil,
              itemsTotalKobo: plan.itemsKobo,
              deliveryTotalKobo: plan.deliveryKobo,
              discountTotalKobo: plan.discountKobo,
              grandTotalKobo: plan.grandKobo,
              promoCode: promoStatus?.applied ? promoStatus.code : null,
              idempotencyKey: input.idempotencyKey,
              merchantOrders: {
                create: plan.groups.map((g, i) => ({
                  ref: subOrderRef(ref, i),
                  merchantId: g.merchant.id,
                  method: g.method!,
                  deliveryFeeKobo: g.deliveryFeeKobo,
                  discountKobo: g.discountKobo,
                  etaText: g.method === 'DELIVERY' ? g.delivery?.etaText : null,
                  items: {
                    create: g.lines.map((l, li) => {
                      const bps = rateFor(
                        g.merchant.id,
                        l.variant.product.categoryId,
                      );
                      const lineKobo = l.variant.priceKobo * BigInt(l.qty);
                      // Items discounts are shared across lines; free delivery isn't an items discount.
                      const shares = allocate(
                        g.promotion?.type === 'FREE_DELIVERY'
                          ? 0n
                          : g.discountKobo,
                        g.lines.map((x) => x.variant.priceKobo * BigInt(x.qty)),
                      );
                      return {
                        discountKobo: shares[li],
                        variantId: l.variantId,
                        productName: l.variant.product.name,
                        variantName: l.variant.name,
                        sku: l.variant.sku,
                        imageUrl: l.variant.product.images[0]?.url ?? null,
                        qty: l.qty,
                        unitPriceKobo: l.variant.priceKobo,
                        commissionRateBps: bps,
                        // Commission on what the customer actually paid for the line.
                        commissionKobo: commissionKobo(
                          lineKobo - shares[li],
                          bps,
                        ),
                      };
                    }),
                  },
                })),
              },
            },
            include: orderInclude,
          });

          for (const g of plan.groups) {
            if (!g.promotion) continue;
            const mo = created.merchantOrders.find(
              (x) => x.merchantId === g.merchant.id,
            )!;
            await tx.promotionRedemption.create({
              data: {
                promotionId: g.promotion.id,
                orderId: created.id,
                merchantOrderId: mo.id,
                customerId: userId,
                discountKobo: g.discountKobo,
              },
            });
          }

          await tx.stockReservation.createMany({
            data: lines.map((l) => ({
              variantId: l.variantId,
              orderId: created.id,
              qty: l.qty,
              expiresAt: holdUntil,
            })),
          });
          await tx.inventoryMovement.createMany({
            data: lines.map((l) => ({
              variantId: l.variantId,
              delta: -l.qty,
              reason: 'RESERVATION' as const,
              refType: 'Order',
              refId: created.id,
              actorUserId: userId,
            })),
          });
          await tx.orderEvent.create({
            data: {
              orderId: created.id,
              field: 'PAYMENT',
              toStatus: 'AWAITING_PAYMENT',
              actorType: 'CUSTOMER',
              actorId: userId,
              note: 'Order placed',
            },
          });
          if (cartId)
            await tx.cartItem.deleteMany({
              where: {
                cartId,
                variantId: { in: lines.map((l) => l.variantId) },
              },
            });
          return created;
        });
        return { order: this.view(order), replayed: false };
      } catch (e) {
        if (
          e instanceof Prisma.PrismaClientKnownRequestError &&
          e.code === 'P2002'
        ) {
          const target = JSON.stringify(e.meta?.target ?? '');
          if (target.includes('idempotencyKey')) {
            // A concurrent retry with the same key won the race; return its order.
            const winner = await this.prisma.order.findUnique({
              where: { idempotencyKey: input.idempotencyKey },
              include: orderInclude,
            });
            if (winner && winner.customerId === userId)
              return { order: this.view(winner), replayed: true };
            throw new ConflictException('This request id was already used');
          }
          continue; // order ref collision: try another ref
        }
        throw e;
      }
    }
    throw new ConflictException(
      'Could not create the order. Please try again.',
    );
  }

  async orderForCustomer(userId: string, ref: string) {
    const order = await this.prisma.order.findUnique({
      where: { ref },
      include: orderInclude,
    });
    // Same response for "not yours" and "doesn't exist", so refs can't be probed.
    if (!order || order.customerId !== userId)
      throw new NotFoundException('Order not found');
    return this.view(order);
  }

  async ordersForCustomer(userId: string) {
    const orders = await this.prisma.order.findMany({
      where: { customerId: userId },
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: orderInclude,
    });
    return orders.map((o) => this.view(o));
  }

  /** Customer view of an order. Commission, internal ids and merchant notes are never exposed. */
  view(o: OrderWithParts) {
    return {
      ref: o.ref,
      createdAt: o.createdAt,
      channel: o.channel,
      paymentStatus: o.paymentStatus,
      paymentMethod: o.paymentMethod,
      holdUntil: o.holdUntil,
      paidAt: o.paidAt,
      contact: {
        name: o.contactName,
        phone: o.contactPhone,
        whatsappUpdates: o.whatsappUpdates,
      },
      address: {
        state: o.addressState,
        area: o.addressArea,
        line: o.addressLine,
        instructions: o.instructions,
      },
      totals: {
        itemsKobo: kobo(o.itemsTotalKobo),
        deliveryKobo: kobo(o.deliveryTotalKobo),
        discountKobo: kobo(o.discountTotalKobo),
        grandTotalKobo: kobo(o.grandTotalKobo),
      },
      // Whole-payment refunds, e.g. a late or duplicate payment.
      refunds: o.refunds.map(refundView),
      subOrders: o.merchantOrders.map((mo) => ({
        ref: mo.ref,
        store: { slug: mo.merchant.slug, name: mo.merchant.name },
        method: mo.method,
        deliveryFeeKobo: kobo(mo.deliveryFeeKobo),
        discountKobo: kobo(mo.discountKobo),
        etaText: mo.etaText,
        pickupAddress:
          mo.method === 'PICKUP' ? mo.merchant.pickupAddress : null,
        fulfilmentStatus: mo.fulfilmentStatus,
        deliveryStatus: mo.deliveryStatus,
        dispatch: mo.dispatchCourier
          ? {
              courier: mo.dispatchCourier,
              contact: mo.dispatchContact,
              trackingRef: mo.trackingRef,
            }
          : null,
        rejectReason: mo.rejectReason,
        cancelReason: mo.cancelReason,
        refunds: mo.refunds.map(refundView),
        items: mo.items.map((i) => ({
          productName: i.productName,
          variantName: i.variantName,
          imageUrl: i.imageUrl,
          qty: i.qty,
          unitPriceKobo: kobo(i.unitPriceKobo),
          lineTotalKobo: kobo(i.unitPriceKobo * BigInt(i.qty)),
        })),
      })),
      promoCode: o.promoCode,
    };
  }
}

const refundView = (r: {
  amountKobo: bigint;
  status: string;
  reason: string;
  createdAt: Date;
  completedAt: Date | null;
}) => ({
  amountKobo: kobo(r.amountKobo),
  status: r.status,
  reason: r.reason,
  createdAt: r.createdAt,
  completedAt: r.completedAt,
});
