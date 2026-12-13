import { useEffect, useState } from 'react';
import { pageTitle } from '../components/RouteTitle';
import { ProductReviews } from '../components/storefront/ProductReviews';
import { Stars } from '../components/storefront/Stars';
import { Link, useParams } from 'react-router-dom';
import { BadgeCheckIcon, CheckIcon, MessageCircleIcon, MinusIcon, PlusIcon, ShieldCheckIcon, StoreIcon, TagIcon, TruckIcon } from 'lucide-react';
import { fromProduct, nigerianStates, type ApiProduct, type CatalogueProduct, type Merchant } from '../data/catalogue';
import { categoryPath } from '../components/storefront/StoreHeader';
import { StoreLayout } from '../components/storefront/StoreLayout';
import { formatNaira } from '../lib/format';
import { useApi } from '../hooks/useApi';
import { useShopperState, whatsappShare } from '../hooks/useShopperState';
import { errorMessage } from '../lib/api';
import { CART_MAX_QTY, useCart } from '../state/CartStore';

export function ProductPage() {
  const { id } = useParams();
  const res = useApi<ApiProduct>(id ? `/products/${encodeURIComponent(id)}` : null);
  const loaded = res.data ? fromProduct(res.data) : undefined;
  const productName = loaded?.product.name;
  useEffect(() => {
    if (productName) document.title = pageTitle(productName);
  }, [productName]);

  return (
    <StoreLayout>
      <div className="mx-auto max-w-[1240px] px-5 py-8">
        {loaded ?
        <ProductDetail key={loaded.product.id} product={loaded.product} merchant={loaded.merchant} /> :
        res.loading || (res.error && res.error.status !== 404) ?
        <div className="rounded bg-market-paper px-6 py-16 text-center text-sm text-neutral-600" aria-busy={res.loading}>
            {res.loading ? 'Loading product…' :
          <>
                {res.error?.message}{' '}
                <button type="button" onClick={() => void res.reload()} className="font-medium underline">Try again</button>
              </>
          }
          </div> :

        <div className="rounded bg-market-paper px-6 py-16 text-center">
            <h1 className="text-2xl font-medium">This product isn’t available</h1>
            <p className="mt-2 text-sm text-neutral-600">It may have been removed by the seller or is no longer listed.</p>
            <Link to="/search" className="mt-6 inline-flex h-10 items-center rounded-sm bg-market-amber px-5 text-sm font-medium hover:bg-market-amberDark">
              Browse products
            </Link>
          </div>
        }
      </div>
    </StoreLayout>);

}

function ProductDetail({ product: p, merchant }: {product: CatalogueProduct;merchant: Merchant;}) {
  const cart = useCart();
  const hasChoice = p.variants.length > 1;
  // Pre-select the only variant; require a choice when there are several (PRD §6.4).
  const [variantId, setVariantId] = useState<string | null>(hasChoice ? null : p.variants[0].id);
  const [qty, setQty] = useState(1);
  const [added, setAdded] = useState(false);
  const [needChoice, setNeedChoice] = useState(false);
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState('');

  const variant = p.variants.find((v) => v.id === variantId);
  const price = variant?.price ?? Math.min(...p.variants.map((v) => v.price));
  const anyStock = p.variants.some((v) => v.stock > 0);
  // The store's automatic offers (no code needed); codes stay private.
  const offers = useApi<{name: string;label: string;endsAt: string | null;}[]>(`/stores/${encodeURIComponent(merchant.id)}/promotions`).data ?? [];
  const inCart = variant ? cart.lines.find((l) => l.variantId === variant.id)?.qty ?? 0 : 0;
  const maxQty = variant ? Math.max(0, Math.min(CART_MAX_QTY, variant.stock - inCart)) : CART_MAX_QTY;
  const stockText = !variant ?
  null :
  variant.stock <= 0 ?
  'Out of stock' :
  variant.stock <= 5 ?
  `Only ${variant.stock} left` :
  'In stock';

  const add = async () => {
    if (!variant) {
      setNeedChoice(true);
      return;
    }
    setAdding(true);
    setAdded(false);
    setAddError('');
    try {
      // The server checks stock and remembers the price seen (PRD §6.4).
      await cart.add(p.id, variant.id, Math.min(qty, maxQty));
      setAdded(true);
      setQty(1);
    } catch (e) {
      setAddError(errorMessage(e));
    } finally {
      setAdding(false);
    }
  };

  const deliveryStates = Object.keys(merchant?.deliveryRates ?? {});
  const [shopperState, setShopperState] = useShopperState();
  const myRate = shopperState ? merchant?.deliveryRates[shopperState] : undefined;
  const fees = Object.values(merchant?.deliveryRates ?? {}).map((r) => r.fee);

  return (
    <>
      <nav aria-label="Breadcrumb" className="text-xs text-neutral-500">
        <Link to="/" className="hover:text-market-ink">Home</Link>
        <span aria-hidden="true"> / </span>
        <Link to={categoryPath(p.category)} className="hover:text-market-ink">{p.category}</Link>
        <span aria-hidden="true"> / </span>
        <span aria-current="page">{p.name}</span>
      </nav>

      <div className="mt-5 grid gap-10 lg:grid-cols-2">
        <div className="aspect-square overflow-hidden rounded bg-market-paper">
          <img src={p.images[0]} alt={p.name} className="h-full w-full object-contain mix-blend-multiply" />
        </div>

        <div>
          <h1 className="text-3xl font-medium leading-tight">{p.name}</h1>
          {p.rating &&
          <a href="#reviews" className="mt-2 inline-flex items-center gap-1.5 text-sm text-neutral-600 hover:underline">
              <Stars value={p.rating.average} size="md" />
              <span className="tabular-nums">{p.rating.average.toFixed(1)} · {p.rating.count} {p.rating.count === 1 ? 'review' : 'reviews'}</span>
            </a>
          }
          {merchant &&
          <p className="mt-2 flex items-center gap-1.5 text-sm text-neutral-600">
              {merchant.verified && <BadgeCheckIcon className="h-4 w-4 text-market-amberDark" aria-hidden="true" />}
              Sold by <Link to={`/store/${merchant.id}`} className="font-medium text-market-ink underline-offset-2 hover:underline">{merchant.name}</Link>
              {merchant.verified && <span className="text-neutral-500">· Verified seller</span>}
            </p>
          }

          <div className="mt-5 flex flex-wrap items-end justify-between gap-3">
            <p className="text-3xl font-semibold">
              {!variant && hasChoice && <span className="mr-1.5 text-base font-normal text-neutral-500">From</span>}
              {formatNaira(price)}
            </p>
            <a href={whatsappShare(`${p.name}, ${formatNaira(price)} on WakaTrade:`, window.location.href)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-sm font-medium text-[#128C4B] hover:underline">
              <MessageCircleIcon className="h-4 w-4" aria-hidden="true" /> Share on WhatsApp
            </a>
          </div>
          {offers.map((o) =>
          <p key={o.name} className="mt-2 flex items-start gap-1.5 rounded-sm bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
              <TagIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span><span className="font-medium">{o.label}</span> from {merchant.name}, applied at checkout{o.endsAt ? ` · ends ${new Date(o.endsAt).toLocaleDateString('en-NG', { day: 'numeric', month: 'short' })}` : ''}.</span>
            </p>
          )}

          {hasChoice &&
          <fieldset className="mt-6" aria-describedby={needChoice ? 'variant-error' : undefined}>
              <legend className="text-sm font-medium">Choose an option</legend>
              <div className="mt-2 flex flex-wrap gap-2">
                {p.variants.map((v) => {
                const selected = v.id === variantId;
                const out = v.stock <= 0;
                return (
                  <button
                    key={v.id}
                    type="button"
                    aria-pressed={selected}
                    disabled={out}
                    onClick={() => {
                      setVariantId(v.id);
                      setNeedChoice(false);
                      setAdded(false);
                      setQty(1);
                    }}
                    className={`min-h-10 rounded-sm border px-4 py-2 text-sm transition-colors ${
                    selected ?
                    'border-market-ink bg-market-ink text-white' :
                    out ?
                    'cursor-not-allowed border-neutral-200 text-neutral-400 line-through' :
                    'border-neutral-300 hover:border-market-ink'}`
                    }>

                      {v.name}
                      {new Set(p.variants.map((x) => x.price)).size > 1 && <span className="ml-1.5 opacity-80">{formatNaira(v.price)}</span>}
                      {out && <span className="sr-only"> (out of stock)</span>}
                    </button>);

              })}
              </div>
              {needChoice &&
            <p id="variant-error" className="mt-2 text-sm text-red-700">
                  Choose an option before adding to cart.
                </p>
            }
            </fieldset>
          }

          {stockText &&
          <p className={`mt-4 text-sm font-medium ${variant!.stock <= 0 ? 'text-red-700' : variant!.stock <= 5 ? 'text-amber-800' : 'text-green-800'}`}>
              {stockText}
            </p>
          }

          {anyStock ?
          <div className="mt-6 flex flex-wrap items-center gap-3">
              <div className="flex h-12 items-center rounded-sm border border-neutral-300" role="group" aria-label="Quantity">
                <button
                type="button"
                aria-label="Decrease quantity"
                disabled={qty <= 1}
                onClick={() => setQty((n) => Math.max(1, n - 1))}
                className="flex h-full w-11 items-center justify-center disabled:opacity-40">

                  <MinusIcon className="h-4 w-4" aria-hidden="true" />
                </button>
                <span className="w-8 text-center tabular-nums" aria-live="polite">{qty}</span>
                <button
                type="button"
                aria-label="Increase quantity"
                disabled={!!variant && qty >= maxQty}
                onClick={() => setQty((n) => Math.min(maxQty || CART_MAX_QTY, n + 1))}
                className="flex h-full w-11 items-center justify-center disabled:opacity-40">

                  <PlusIcon className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
              <button
              type="button"
              onClick={() => void add()}
              disabled={adding || !!variant && maxQty <= 0}
              aria-busy={adding}
              className="h-12 flex-1 rounded-sm bg-market-amber px-6 text-sm font-semibold text-market-ink transition-colors hover:bg-market-amberDark disabled:cursor-not-allowed disabled:opacity-50 sm:flex-none">

                {variant && variant.stock > 0 && maxQty <= 0 ? 'All available stock is in your cart' : 'Add to cart'}
              </button>
            </div> :

          <p className="mt-6 rounded-sm bg-market-paper px-4 py-3 text-sm">This product is out of stock right now.</p>
          }

          <div aria-live="polite">
            {addError &&
            <p className="mt-4 rounded-sm bg-red-50 px-4 py-3 text-sm text-red-800">{addError}</p>
            }
            {added &&
            <p className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-sm bg-green-50 px-4 py-3 text-sm text-green-900">
                <CheckIcon className="h-4 w-4" aria-hidden="true" />
                Added to your cart.
                <Link to="/cart" className="font-semibold underline underline-offset-2">View cart</Link>
              </p>
            }
          </div>

          <ul className="mt-8 space-y-3 border-t border-neutral-100 pt-6 text-sm text-neutral-700">
            <li className="flex gap-3">
              <TruckIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1">
                <label htmlFor="pp-state" className="font-medium text-market-ink">Delivery to </label>
                <select id="pp-state" value={shopperState} onChange={(e) => setShopperState(e.target.value)} className="rounded-sm border border-neutral-300 bg-white px-1.5 py-0.5 text-sm">
                  <option value="">choose your state</option>
                  {nigerianStates.map((s) => <option key={s}>{s}</option>)}
                </select>
                <span className="block">
                  {!shopperState ?
                  deliveryStates.length ?
                  `The seller delivers to ${deliveryStates.length} ${deliveryStates.length === 1 ? 'state' : 'states'}, from ${formatNaira(Math.min(...fees))}.` :
                  'This seller doesn’t deliver; pickup only.' :
                  myRate ?
                  <><span className="font-medium text-market-ink">{myRate.fee ? formatNaira(myRate.fee) : 'Free delivery'}</span>{myRate.days ? ` · ${myRate.days}` : ''}</> :
                  <span className="text-amber-800">This seller doesn’t deliver to {shopperState}{merchant?.pickup ? ', but you can pick up (below).' : '.'}</span>}
                </span>
              </span>
            </li>
            {merchant?.pickup &&
            <li className="flex gap-3">
                <StoreIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Free pickup from {merchant.pickup}.</span>
              </li>
            }
            <li className="flex gap-3">
              <ShieldCheckIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Pay securely. Sellers only start on your order after our payment partner confirms your payment.</span>
            </li>
          </ul>

          <section className="mt-8" aria-labelledby="about-heading">
            <h2 id="about-heading" className="text-lg font-medium">About this product</h2>
            <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-neutral-700">{p.description}</p>
          </section>
        </div>
      </div>
      <ProductReviews productId={p.id} />
    </>);

}
