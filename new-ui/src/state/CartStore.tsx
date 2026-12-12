import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, naira, type ApiError } from '../lib/api';
import { useAuth } from './AuthStore';

export type LineIssue =
{kind: 'unavailable';} |
{kind: 'out_of_stock';} |
{kind: 'reduced';available: number;} |
{kind: 'price';from: number;to: number;};

export type CartStore = {slug: string;name: string;city: string;};

/** One cart line, checked live by the server against stock and price (PRD §6.4). */
export type CheckedLine = {
  productId: string;
  variantId: string;
  qty: number;
  /** Naira the customer saw when adding. */
  seenPrice: number;
  store: CartStore;
  product: {id: string;merchantId: string;name: string;images: string[];};
  variant: {id: string;name: string;price: number;stock: number;};
  issue?: LineIssue;
};

type ApiCart = {
  groups: {
    store: CartStore;
    items: {
      variantId: string;
      productId: string;
      productName: string;
      variantName: string;
      imageUrl: string | null;
      store: CartStore;
      qty: number;
      unitPriceKobo: number;
      seenPriceKobo: number;
      available: number;
      issue?:
      {kind: 'unavailable';} |
      {kind: 'out_of_stock';} |
      {kind: 'reduced';available: number;} |
      {kind: 'price';fromKobo: number;toKobo: number;};
    }[];
  }[];
  itemCount: number;
  subtotalKobo: number;
  hasIssues: boolean;
};

type Cart = {
  /** False until the first load finishes. */
  ready: boolean;
  checked: CheckedLine[];
  /** Kept for callers that only need variant ids and quantities. */
  lines: CheckedLine[];
  hasIssues: boolean;
  count: number;
  /** Naira, excluding lines that can't be bought. */
  subtotal: number;
  /** Each action resolves with the new cart, or rejects with an ApiError to show. */
  add: (productId: string, variantId: string, qty: number) => Promise<void>;
  setQty: (variantId: string, qty: number) => Promise<void>;
  remove: (variantId: string) => Promise<void>;
  /** Accepts current prices and available quantities; drops lines that can't be bought. */
  acceptUpdates: () => Promise<void>;
  refresh: () => Promise<void>;
  /** Last action error, cleared by the next action. */
  error: ApiError | null;
};

const MAX_QTY = 20;
const CartContext = createContext<Cart | null>(null);

function toLines(c: ApiCart): CheckedLine[] {
  return c.groups.flatMap((g) =>
  g.items.map((i) => ({
    productId: i.productId,
    variantId: i.variantId,
    qty: i.qty,
    seenPrice: naira(i.seenPriceKobo),
    store: i.store,
    product: { id: i.productId, merchantId: i.store.slug, name: i.productName, images: i.imageUrl ? [i.imageUrl] : [] },
    variant: { id: i.variantId, name: i.variantName, price: naira(i.unitPriceKobo), stock: i.available },
    issue: !i.issue ?
    undefined :
    i.issue.kind === 'price' ?
    { kind: 'price', from: naira(i.issue.fromKobo), to: naira(i.issue.toKobo) } :
    i.issue
  }))
  );
}

/**
 * The cart lives on the server (PRD §6.4): guests get a cookie, and the cart is
 * merged into the account on sign-in, so it follows the customer to WhatsApp.
 */
export function CartProvider({ children }: {children: ReactNode;}) {
  const { user } = useAuth();
  const [cart, setCart] = useState<ApiCart | null>(null);
  const [error, setError] = useState<ApiError | null>(null);

  const run = useCallback(async (path: string, method: string, body?: unknown) => {
    setError(null);
    try {
      setCart(await api<ApiCart>(path, { method, body }));
    } catch (e) {
      setError(e as ApiError);
      // Show the server's current view even when the action was refused.
      await api<ApiCart>('/cart').then(setCart).catch(() => undefined);
      throw e;
    }
  }, []);

  const refresh = useCallback(() => run('/cart', 'GET').catch(() => undefined), [run]);

  // Load once we know who is signed in, and again whenever that changes:
  // signing in merges the guest cart into the account.
  const who = user === undefined ? null : user?.id ?? 'guest';
  useEffect(() => {
    if (who !== null) void refresh();
  }, [who, refresh]);

  const value = useMemo<Cart>(() => {
    const checked = cart ? toLines(cart) : [];
    return {
      ready: cart !== null,
      checked,
      lines: checked,
      hasIssues: cart?.hasIssues ?? false,
      count: cart?.itemCount ?? 0,
      subtotal: naira(cart?.subtotalKobo ?? 0),
      error,
      add: (_productId, variantId, qty) => run('/cart/items', 'POST', { variantId, qty }),
      setQty: (variantId, qty) =>
      run(`/cart/items/${variantId}`, 'PATCH', { qty: Math.max(1, Math.min(MAX_QTY, qty)) }),
      remove: (variantId) => run(`/cart/items/${variantId}`, 'DELETE'),
      acceptUpdates: () => run('/cart/accept-changes', 'POST', {}),
      refresh
    };
  }, [cart, error, run, refresh]);

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): Cart {
  const c = useContext(CartContext);
  if (!c) throw new Error('useCart must be used inside CartProvider');
  return c;
}

export const CART_MAX_QTY = MAX_QTY;
