import { StarIcon } from 'lucide-react';

/** Read-only star rating, e.g. 4.3 → four full stars and a partial one. */
export function Stars({ value, size = 'sm' }: {value: number;size?: 'sm' | 'md';}) {
  const px = size === 'md' ? 'h-4 w-4' : 'h-3.5 w-3.5';
  return (
    <span className="inline-flex items-center gap-0.5" role="img" aria-label={`${value.toFixed(1)} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((i) => {
        const fill = Math.max(0, Math.min(1, value - (i - 1)));
        return (
          <span key={i} className={`relative inline-block ${px}`} aria-hidden="true">
            <StarIcon className={`absolute inset-0 ${px} text-neutral-300`} />
            <span className="absolute inset-0 overflow-hidden" style={{ width: `${fill * 100}%` }}>
              <StarIcon className={`${px} fill-market-amber text-market-amber`} />
            </span>
          </span>);
      })}
    </span>);

}
