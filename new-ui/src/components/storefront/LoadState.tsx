import { AlertCircleIcon } from 'lucide-react';
import type { ApiError } from '../../lib/api';

/** Grid placeholders while products load. */
export function TileSkeletons({ count }: {count: number;}) {
  return (
    <ul className="mt-6 grid grid-cols-2 gap-x-5 gap-y-8 sm:grid-cols-3 lg:grid-cols-4" aria-busy="true" aria-label="Loading products">
      {Array.from({ length: count }, (_, i) =>
      <li key={i} className="motion-safe:animate-pulse">
          <div className="aspect-square rounded bg-market-paper" />
          <div className="mt-3 h-4 w-4/5 rounded bg-market-paper" />
          <div className="mt-2 h-4 w-1/3 rounded bg-market-paper" />
        </li>
      )}
    </ul>);

}

/** A failed load with a way to try again. */
export function LoadProblem({ error, onRetry }: {error: ApiError;onRetry: () => void;}) {
  return (
    <div role="alert" className="mt-6 flex flex-wrap items-start gap-3 rounded-sm border border-red-200 bg-red-50 p-4 text-sm text-red-900">
      <AlertCircleIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <p className="flex-1">{error.message}</p>
      <button type="button" onClick={onRetry} className="h-9 rounded-sm bg-market-ink px-4 font-medium text-white hover:bg-black">
        Try again
      </button>
    </div>);

}
