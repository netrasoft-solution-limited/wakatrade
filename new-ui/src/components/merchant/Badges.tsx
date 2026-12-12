import { productStock, type MerchantProduct, type ProductStatus } from '../../data/merchantProducts';
import { stockLevel } from '../../hooks/useMerchantProducts';

export const statusLabels: Record<ProductStatus, string> = {
  published: 'Published',
  pending_review: 'In review',
  draft: 'Draft',
  rejected: 'Rejected',
  archived: 'Archived'
};

const statusStyles: Record<ProductStatus, string> = {
  published: 'bg-brand-soft text-brand-dark',
  pending_review: 'bg-amber-50 text-amber-800',
  draft: 'bg-canvas text-neutral-700 ring-1 ring-inset ring-line',
  rejected: 'bg-red-50 text-red-700',
  archived: 'bg-neutral-100 text-neutral-600'
};

export function StatusBadge({ status }: {status: ProductStatus;}) {
  return (
    <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${statusStyles[status]}`}>
      {statusLabels[status]}
    </span>);

}

/** A published listing with edits waiting for review; the live version stays visible. */
export function RevisionBadge() {
  return (
    <span className="inline-flex items-center whitespace-nowrap rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800 ring-1 ring-inset ring-amber-200">
      Changes in review
    </span>);

}

export function StockIndicator({ product }: {product: MerchantProduct;}) {
  const level = stockLevel(product);
  const stock = productStock(product);
  const dot = level === 'out' ? 'bg-red-500' : level === 'low' ? 'bg-amber-500' : 'bg-brand';
  const text = level === 'out' ? 'Out of stock' : level === 'low' ? `${stock} left · Low` : `${stock} in stock`;
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap text-sm ${level === 'out' ? 'font-medium text-red-700' : level === 'low' ? 'font-medium text-amber-800' : 'text-ink'}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${dot}`} aria-hidden="true" />
      {text}
    </span>);

}
