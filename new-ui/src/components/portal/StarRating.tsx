import { StarIcon } from 'lucide-react';

type StarRatingProps = {rating: number;size?: number;};

export function StarRating({ rating, size = 12 }: StarRatingProps) {
  return (
    <div className="flex items-center gap-0.5" aria-label={`${rating} out of 5 stars`} role="img">
      {[1, 2, 3, 4, 5].map((i) =>
      <StarIcon
        key={i}
        style={{ width: size, height: size }}
        className={i <= rating ? 'fill-amber-400 text-amber-400' : 'fill-neutral-200 text-neutral-200'}
        aria-hidden="true" />

      )}
    </div>);

}