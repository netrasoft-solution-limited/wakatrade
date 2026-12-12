import { Link } from 'react-router-dom';
import { BadgeCheckIcon } from 'lucide-react';
import type { ProductSummary } from '../../data/catalogue';
import { formatNaira } from '../../lib/format';
import { Stars } from './Stars';

export const productPath = (p: {id: string;}) => `/product/${p.id}`;

export function ProductTile({ product: p }: {product: ProductSummary;}) {
  const out = !p.inStock;
  const many = p.hasPriceRange;
  const merchant = p.merchant;
  return (
    <Link to={productPath(p)} className="group block">
      <div className="relative aspect-square overflow-hidden rounded bg-market-paper">
        <img
          src={p.image ?? undefined}
          alt=""
          loading="lazy"
          className={`h-full w-full object-contain mix-blend-multiply transition-transform duration-300 ease-out group-hover:scale-[1.03] ${out ? 'opacity-50' : ''}`} />

        {out &&
        <span className="absolute left-2 top-2 rounded-sm bg-white px-2 py-0.5 text-[11px] font-semibold text-market-ink">Out of stock</span>
        }
      </div>
      <p className="mt-3 line-clamp-2 text-[15px] font-medium leading-snug text-market-ink group-hover:underline">{p.name}</p>
      <p className="mt-1 text-base font-semibold text-market-ink">
        {many && <span className="mr-1 text-xs font-normal text-neutral-500">From</span>}
        {formatNaira(p.minPrice)}
      </p>
      {p.rating &&
      <p className="mt-0.5 flex items-center gap-1 text-xs text-neutral-600">
          <Stars value={p.rating.average} />
          <span className="tabular-nums">{p.rating.average.toFixed(1)} ({p.rating.count})</span>
        </p>
      }
      {merchant &&
      <p className="mt-0.5 flex items-center gap-1 text-xs text-neutral-500">
          {merchant.verified && <BadgeCheckIcon className="h-3.5 w-3.5 text-market-amberDark" aria-label="Verified seller" />}
          {merchant.name} · {merchant.city}
        </p>
      }
    </Link>);

}
