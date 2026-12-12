import { useEffect, useState } from 'react';
import { CheckIcon, HeartIcon, MapPinIcon, ShoppingBagIcon } from 'lucide-react';
import { StarRating } from './StarRating';
import { formatNaira } from '../../lib/format';
import type { PortalProduct } from '../../data/portalProducts';

type ProductCardProps = {product: PortalProduct;onAddToCart: () => void;};

export function ProductCard({ product, onAddToCart }: ProductCardProps) {
  const [liked, setLiked] = useState(product.wishlisted);
  const [added, setAdded] = useState(false);

  useEffect(() => {
    if (!added) return;
    const t = setTimeout(() => setAdded(false), 1400);
    return () => clearTimeout(t);
  }, [added]);

  return (
    <article className="flex flex-col overflow-hidden rounded-2xl border border-line bg-white">
      <div className="aspect-[4/3] bg-tile">
        <img src={product.image} alt={product.name} className="h-full w-full object-contain mix-blend-multiply" loading="lazy" />
      </div>
      <div className="flex flex-1 flex-col p-3.5">
        <div className="flex items-start justify-between gap-2">
          <h3 className="line-clamp-1 text-[15px] font-semibold text-ink">{product.name}</h3>
          <button
            type="button"
            onClick={() => setLiked((l) => !l)}
            aria-pressed={liked}
            aria-label={liked ? `Remove ${product.name} from wishlist` : `Add ${product.name} to wishlist`}
            className="-mr-1 -mt-0.5 shrink-0 rounded p-1 transition-transform duration-150 active:scale-90">
            
            <HeartIcon className={`h-4 w-4 ${liked ? 'fill-red-500 text-red-500' : 'text-ink'}`} />
          </button>
        </div>
        <div className="mt-2 flex items-center gap-2">
          <StarRating rating={product.rating} />
          <span className="text-[11px] text-muted">{product.reviews}</span>
        </div>
        <p className="mt-1.5 flex items-center gap-1 text-[11px] text-muted">
          <MapPinIcon className="h-3 w-3" aria-hidden="true" />
          {product.location}
        </p>
        <div className="mt-3">
          <p className="text-lg font-semibold leading-none text-ink">{formatNaira(product.price)}</p>
          <p className="mt-1 text-[11px] text-muted">{product.soldLabel}</p>
        </div>
        <div className="mt-auto pt-4">
        <button
            type="button"
            onClick={() => {
              onAddToCart();
              setAdded(true);
            }}
            className="flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-brand text-xs font-medium text-white transition-colors duration-150 hover:bg-brand-dark focus:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2">
            
          {added ? <CheckIcon className="h-3.5 w-3.5" aria-hidden="true" /> : <ShoppingBagIcon className="h-3.5 w-3.5" aria-hidden="true" />}
          {added ? 'Added' : 'Add to Cart'}
        </button>
        </div>
      </div>
    </article>);

}