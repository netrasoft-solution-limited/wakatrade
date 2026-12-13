import { Link } from 'react-router-dom';
import { AlertTriangleIcon, BadgeCheckIcon, MinusIcon, PlusIcon, ShoppingCartIcon, Trash2Icon } from 'lucide-react';
import { productPath } from '../components/storefront/ProductTile';
import { StoreLayout } from '../components/storefront/StoreLayout';
import { formatNaira } from '../lib/format';
import { useState } from 'react';
import { CART_MAX_QTY, useCart, type CheckedLine, type LineIssue } from '../state/CartStore';

export function issueText(issue: LineIssue) {
  switch (issue.kind) {
    case 'unavailable':return 'No longer available.';
    case 'out_of_stock':return 'Now out of stock.';
    case 'reduced':return `Only ${issue.available} left — quantity will be reduced.`;
    case 'price':return `Price changed from ${formatNaira(issue.from)} to ${formatNaira(issue.to)}.`;
  }
}

/** Cart lines grouped by seller, in first-added order. */
export function groupByMerchant(lines: CheckedLine[]) {
  const groups = new Map<string, CheckedLine[]>();
  lines.forEach((l) => {
    const key = l.product?.merchantId ?? 'unknown';
    groups.set(key, [...(groups.get(key) ?? []), l]);
  });
  return [...groups.entries()];
}

export function CartPage() {
  const cart = useCart();
  const valid = cart.checked.filter((l) => !l.issue || l.issue.kind === 'price');
  const subtotal = cart.subtotal;
  const groups = groupByMerchant(cart.checked);

  return (
    <StoreLayout>
      <div className="mx-auto max-w-[1240px] px-5 py-8">
        <h1 className="text-3xl font-medium">Your cart</h1>

        {!cart.ready ?
        <p className="mt-8 rounded bg-market-paper px-6 py-16 text-center text-sm text-neutral-600" aria-busy="true">Loading your cart…</p> :
        cart.lines.length === 0 ?
        <div className="mt-8 flex flex-col items-center rounded bg-market-paper px-6 py-16 text-center">
            <ShoppingCartIcon className="h-10 w-10 text-neutral-500" aria-hidden="true" />
            <h2 className="mt-4 text-lg font-medium">Your cart is empty</h2>
            <Link to="/search" className="mt-5 inline-flex h-10 items-center rounded-sm bg-market-amber px-5 text-sm font-medium hover:bg-market-amberDark">
              Start shopping
            </Link>
          </div> :

        <div className="mt-6 grid gap-8 lg:grid-cols-[minmax(0,1fr)_360px]">
            <div className="flex flex-col gap-6">
              {cart.hasIssues &&
            <div role="alert" className="flex flex-wrap items-start gap-3 rounded-sm border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
                  <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <p className="flex-1">Some items changed since you added them. Review the changes below before checking out.</p>
                  <button type="button" onClick={() => void cart.acceptUpdates().catch(() => undefined)} className="h-9 rounded-sm bg-market-ink px-4 text-sm font-medium text-white hover:bg-black">
                    Accept changes
                  </button>
                </div>
            }

              {groups.length > 1 &&
            <p className="text-sm text-neutral-600">
                  Your cart has items from {groups.length} sellers. Each seller sends their items separately, so they may arrive on different days.
                </p>
            }

              {cart.error &&
            <p role="alert" className="rounded-sm border border-red-200 bg-red-50 p-3 text-sm text-red-800">{cart.error.message}</p>
            }

              {groups.map(([merchantId, lines]) => {
              const m = lines[0].store;
              return (
                <section key={merchantId} className="rounded border border-neutral-200" aria-label={`Items from ${m?.name ?? 'seller'}`}>
                    <header className="flex items-center gap-1.5 border-b border-neutral-200 bg-market-paper px-4 py-3 text-sm">
                      <BadgeCheckIcon className="h-4 w-4 text-market-amberDark" aria-hidden="true" />
                      {m ? <Link to={`/store/${m.slug}`} className="font-medium underline-offset-2 hover:underline">{m.name}</Link> : <span className="font-medium">Seller</span>}
                      {m && <span className="text-neutral-500">· ships from {m.city}</span>}
                    </header>
                    <ul className="divide-y divide-neutral-100">
                      {lines.map((l) =>
                    <CartRow key={l.variantId} line={l} />
                    )}
                    </ul>
                  </section>);

            })}
            </div>

            <aside className="h-fit rounded border border-neutral-200 p-5 lg:sticky lg:top-6" aria-label="Order summary">
              <h2 className="text-lg font-medium">Summary</h2>
              <dl className="mt-4 space-y-2 text-sm">
                <div className="flex justify-between">
                  <dt>Items ({cart.count})</dt>
                  <dd className="tabular-nums">{formatNaira(subtotal)}</dd>
                </div>
                <div className="flex justify-between text-neutral-600">
                  <dt>Delivery</dt>
                  <dd>Calculated at checkout</dd>
                </div>
              </dl>
              {cart.hasIssues || valid.length === 0 ?
            <p className="mt-5 rounded-sm bg-market-paper px-3 py-2.5 text-sm">Accept the changes in your cart to continue.</p> :

            <Link
              to="/checkout"
              className="mt-5 flex h-12 items-center justify-center rounded-sm bg-market-amber text-sm font-semibold hover:bg-market-amberDark">

                  Continue to checkout
                </Link>
            }
              <Link to="/search" className="mt-3 block text-center text-sm text-neutral-600 underline-offset-2 hover:underline">
                Continue shopping
              </Link>
            </aside>
          </div>
        }
      </div>
    </StoreLayout>);

}

function CartRow({ line: l }: {line: CheckedLine;}) {
  const cart = useCart();
  const [busy, setBusy] = useState(false);
  const max = Math.min(CART_MAX_QTY, l.variant?.stock ?? 0);
  const act = (p: Promise<void>) => {
    setBusy(true);
    p.catch(() => undefined).finally(() => setBusy(false));
  };
  return (
    <li className="flex gap-4 p-4">
      <div className="h-20 w-20 shrink-0 overflow-hidden rounded bg-market-paper">
        {l.product && <img src={l.product.images[0]} alt="" className="h-full w-full object-contain mix-blend-multiply" />}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
          <div className="min-w-0">
            {l.product ?
            <Link to={productPath(l.product)} className="font-medium hover:underline">{l.product.name}</Link> :

            <p className="font-medium">Unavailable item</p>
            }
            {l.variant?.name && <p className="text-sm text-neutral-600">{l.variant.name}</p>}
          </div>
          <p className="font-semibold tabular-nums">{l.variant ? formatNaira(l.variant.price * l.qty) : '—'}</p>
        </div>
        {l.issue &&
        <p className="mt-1.5 flex items-start gap-1.5 text-sm text-amber-900">
            <AlertTriangleIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {issueText(l.issue)}
          </p>
        }
        <div className="mt-3 flex items-center gap-4">
          {l.variant && l.variant.stock > 0 &&
          <div className="flex h-9 items-center rounded-sm border border-neutral-300" role="group" aria-label={`Quantity of ${l.product?.name ?? 'item'}`}>
              <button
              type="button"
              aria-label="Decrease quantity"
              disabled={busy || l.qty <= 1}
              onClick={() => act(cart.setQty(l.variantId, l.qty - 1))}
              className="flex h-full w-9 items-center justify-center disabled:opacity-40">

                <MinusIcon className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <span className="w-7 text-center text-sm tabular-nums">{l.qty}</span>
              <button
              type="button"
              aria-label="Increase quantity"
              disabled={busy || l.qty >= max}
              onClick={() => act(cart.setQty(l.variantId, l.qty + 1))}
              className="flex h-full w-9 items-center justify-center disabled:opacity-40">

                <PlusIcon className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          }
          <button
            type="button"
            disabled={busy}
            onClick={() => act(cart.remove(l.variantId))}
            className="flex items-center gap-1.5 text-sm text-neutral-600 hover:text-red-700">

            <Trash2Icon className="h-3.5 w-3.5" aria-hidden="true" />
            Remove
          </button>
        </div>
      </div>
    </li>);

}
