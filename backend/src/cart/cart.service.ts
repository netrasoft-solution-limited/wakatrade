import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomToken } from '../common/crypto';
import { kobo } from '../common/money';
import { PrismaService } from '../prisma/prisma.service';

export const MAX_LINE_QTY = 20;
export const MAX_CART_LINES = 50;

export type LineIssue =
  | { kind: 'unavailable' }
  | { kind: 'out_of_stock' }
  | { kind: 'reduced'; available: number }
  | { kind: 'price'; fromKobo: number; toKobo: number };

/** Everything the cart and checkout need about a line, read live from the catalogue. */
const lineInclude = {
  variant: {
    include: {
      product: {
        include: {
          merchant: true,
          images: { orderBy: { position: 'asc' }, take: 1 },
          category: true,
        },
      },
    },
  },
} satisfies Prisma.CartItemInclude;

export type CartLineRow = Prisma.CartItemGetPayload<{
  include: typeof lineInclude;
}>;

/** A variant can be bought only if its listing is published, its merchant approved and it isn't archived. */
type PurchasableCheck = {
  archivedAt: Date | null;
  product: { status: string; merchant: { status: string } };
};

export const isPurchasable = (v: PurchasableCheck) =>
  v.archivedAt === null &&
  v.product.status === 'PUBLISHED' &&
  v.product.merchant.status === 'APPROVED';

export function lineIssue(line: CartLineRow): LineIssue | undefined {
  const v = line.variant;
  if (!isPurchasable(v)) return { kind: 'unavailable' };
  if (v.stock <= 0) return { kind: 'out_of_stock' };
  if (line.qty > v.stock) return { kind: 'reduced', available: v.stock };
  if (v.priceKobo !== line.seenPriceKobo)
    return {
      kind: 'price',
      fromKobo: kobo(line.seenPriceKobo),
      toKobo: kobo(v.priceKobo),
    };
  return undefined;
}

export type CartOwner = { userId: string | null; guestToken: string | null };

/**
 * Server-side carts (PRD §6.4). Signed-in customers have one cart that follows them
 * across web and WhatsApp; guests are identified by an opaque cookie token. A guest
 * cart is merged into the customer's cart when they sign in.
 */
@Injectable()
export class CartService {
  constructor(private readonly prisma: PrismaService) {}

  /** Finds (and optionally creates) the cart; merges a guest cart into the user's. */
  async resolve(
    owner: CartOwner,
    create: boolean,
  ): Promise<{
    cartId: string | null;
    newGuestToken?: string;
    dropGuestToken?: boolean;
  }> {
    const guest = owner.guestToken
      ? await this.prisma.cart.findUnique({
          where: { guestToken: owner.guestToken },
        })
      : null;

    if (owner.userId) {
      let cart = await this.prisma.cart.findFirst({
        where: { userId: owner.userId },
        orderBy: { createdAt: 'asc' },
      });
      if (!cart && (create || guest))
        cart = await this.prisma.cart.create({
          data: { userId: owner.userId },
        });
      if (guest && cart && guest.id !== cart.id)
        await this.mergeInto(guest.id, cart.id);
      return { cartId: cart?.id ?? null, dropGuestToken: !!owner.guestToken };
    }

    if (guest) return { cartId: guest.id };
    if (!create) return { cartId: null };
    const token = randomToken(24);
    const cart = await this.prisma.cart.create({ data: { guestToken: token } });
    return { cartId: cart.id, newGuestToken: token };
  }

  private async mergeInto(fromCartId: string, toCartId: string) {
    await this.prisma.$transaction(async (tx) => {
      const [from, to] = await Promise.all([
        tx.cartItem.findMany({ where: { cartId: fromCartId } }),
        tx.cartItem.findMany({ where: { cartId: toCartId } }),
      ]);
      const existing = new Map(to.map((i) => [i.variantId, i]));
      for (const item of from) {
        const match = existing.get(item.variantId);
        if (match) {
          await tx.cartItem.update({
            where: { id: match.id },
            data: {
              qty: Math.min(MAX_LINE_QTY, match.qty + item.qty),
              seenPriceKobo: item.seenPriceKobo,
            },
          });
        } else {
          await tx.cartItem.create({
            data: {
              cartId: toCartId,
              variantId: item.variantId,
              qty: item.qty,
              seenPriceKobo: item.seenPriceKobo,
            },
          });
        }
      }
      await tx.cart.delete({ where: { id: fromCartId } });
    });
  }

  lines(cartId: string) {
    return this.prisma.cartItem.findMany({
      where: { cartId },
      include: lineInclude,
      orderBy: { createdAt: 'asc' },
    });
  }

  async view(cartId: string | null) {
    const rows = cartId ? await this.lines(cartId) : [];
    const items = rows.map((l) => {
      const v = l.variant;
      const issue = lineIssue(l);
      return {
        variantId: v.id,
        productId: v.productId,
        productName: v.product.name,
        variantName: v.name,
        imageUrl: v.product.images[0]?.url ?? null,
        store: {
          slug: v.product.merchant.slug,
          name: v.product.merchant.name,
          city: v.product.merchant.city,
        },
        qty: l.qty,
        unitPriceKobo: kobo(v.priceKobo),
        seenPriceKobo: kobo(l.seenPriceKobo),
        lineTotalKobo: kobo(v.priceKobo * BigInt(l.qty)),
        available: isPurchasable(v) ? v.stock : 0,
        ...(issue ? { issue } : {}),
      };
    });

    const groups: {
      store: (typeof items)[number]['store'];
      items: typeof items;
    }[] = [];
    for (const item of items) {
      const g = groups.find((x) => x.store.slug === item.store.slug);
      if (g) g.items.push(item);
      else groups.push({ store: item.store, items: [item] });
    }

    return {
      groups,
      itemCount: items.reduce((s, i) => s + i.qty, 0),
      subtotalKobo: items
        .filter((i) => !i.issue || i.issue.kind === 'price')
        .reduce((s, i) => s + i.lineTotalKobo, 0),
      hasIssues: items.some((i) => i.issue),
    };
  }

  async add(cartId: string, variantId: string, qty: number) {
    const variant = await this.prisma.variant.findUnique({
      where: { id: variantId },
      include: { product: { include: { merchant: true } } },
    });
    if (!variant || !isPurchasable(variant))
      throw new NotFoundException('This item isn’t available');
    if (variant.stock <= 0)
      throw new ConflictException('This item is out of stock');

    const existing = await this.prisma.cartItem.findUnique({
      where: { cartId_variantId: { cartId, variantId } },
    });
    if (
      !existing &&
      (await this.prisma.cartItem.count({ where: { cartId } })) >=
        MAX_CART_LINES
    ) {
      throw new ConflictException(
        `A cart can hold up to ${MAX_CART_LINES} different items`,
      );
    }
    const wanted = Math.min(MAX_LINE_QTY, (existing?.qty ?? 0) + qty);
    if (wanted > variant.stock) {
      throw new ConflictException(
        `Only ${variant.stock} available${existing ? `, and you already have ${existing.qty} in your cart` : ''}`,
      );
    }
    await this.prisma.cartItem.upsert({
      where: { cartId_variantId: { cartId, variantId } },
      create: {
        cartId,
        variantId,
        qty: wanted,
        seenPriceKobo: variant.priceKobo,
      },
      update: { qty: wanted, seenPriceKobo: variant.priceKobo },
    });
  }

  async setQty(cartId: string, variantId: string, qty: number) {
    const item = await this.prisma.cartItem.findUnique({
      where: { cartId_variantId: { cartId, variantId } },
      include: { variant: true },
    });
    if (!item) throw new NotFoundException('That item isn’t in your cart');
    if (qty > item.variant.stock)
      throw new ConflictException(`Only ${item.variant.stock} available`);
    await this.prisma.cartItem.update({
      where: { id: item.id },
      data: { qty },
    });
  }

  async remove(cartId: string, variantId: string) {
    await this.prisma.cartItem.deleteMany({ where: { cartId, variantId } });
  }

  /** Customer accepts current prices and quantities; drops lines that can't be bought (PRD §6.4). */
  async acceptChanges(cartId: string) {
    const rows = await this.lines(cartId);
    await this.prisma.$transaction(
      rows.map((l) => {
        const v = l.variant;
        if (!isPurchasable(v) || v.stock <= 0)
          return this.prisma.cartItem.delete({ where: { id: l.id } });
        return this.prisma.cartItem.update({
          where: { id: l.id },
          data: { qty: Math.min(l.qty, v.stock), seenPriceKobo: v.priceKobo },
        });
      }),
    );
  }

  async clear(cartId: string) {
    await this.prisma.cartItem.deleteMany({ where: { cartId } });
  }
}
