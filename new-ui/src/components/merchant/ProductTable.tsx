import { Link } from 'react-router-dom';
import { AlertCircleIcon, ImageOffIcon } from 'lucide-react';
import { productHasPriceRange, productPrice, type MerchantProduct } from '../../data/merchantProducts';
import { formatNaira } from '../../lib/format';
import { RevisionBadge, StatusBadge, StockIndicator } from './Badges';

type Actions = {
  onSubmit: (id: string) => void;
  onArchive: (id: string) => void;
  onRestore: (id: string) => void;
};

type ProductTableProps = Actions & {products: MerchantProduct[];};

const dateFormat = new Intl.DateTimeFormat('en-NG', { day: 'numeric', month: 'short', year: 'numeric' });

export const editPath = (p: MerchantProduct) => `/merchant/products/${p.id}/edit`;

function Price({ product: p }: {product: MerchantProduct;}) {
  return (
    <>
      {productHasPriceRange(p) && <span className="mr-1 text-xs font-normal text-neutral-600">From</span>}
      {formatNaira(productPrice(p))}
    </>);

}

export function ProductTable({ products, ...actions }: ProductTableProps) {
  return (
    <>
      {/* Tablet and desktop */}
      <div className="hidden overflow-x-auto rounded-2xl border border-line bg-white md:block">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-line bg-canvas text-xs font-medium text-neutral-600">
            <tr>
              <th scope="col" className="px-4 py-3 font-medium">Product</th>
              <th scope="col" className="hidden px-4 py-3 font-medium 2xl:table-cell">Category</th>
              <th scope="col" className="px-4 py-3 font-medium">Price</th>
              <th scope="col" className="px-4 py-3 font-medium">Stock</th>
              <th scope="col" className="px-4 py-3 font-medium">Status</th>
              <th scope="col" className="hidden px-4 py-3 text-right font-medium min-[1800px]:table-cell">Sold</th>
              <th scope="col" className="hidden px-4 py-3 font-medium min-[1800px]:table-cell">Updated</th>
              <th scope="col" className="px-4 py-3"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {products.map((p) =>
            <tr key={p.id} className="align-top">
                <td className="min-w-[220px] px-4 py-3">
                  <ProductIdentity product={p} />
                </td>
                <td className="hidden px-4 py-3 text-neutral-700 2xl:table-cell">{p.category || '—'}</td>
                <td className="whitespace-nowrap px-4 py-3 font-medium"><Price product={p} /></td>
                <td className="px-4 py-3"><StockIndicator product={p} /></td>
                <td className="px-4 py-3">
                  <div className="flex flex-col items-start gap-1">
                    <StatusBadge status={p.status} />
                    {p.pendingRevision && <RevisionBadge />}
                  </div>
                </td>
                <td className="hidden px-4 py-3 text-right tabular-nums min-[1800px]:table-cell">{p.sold.toLocaleString('en-NG')}</td>
                <td className="hidden whitespace-nowrap px-4 py-3 text-neutral-600 min-[1800px]:table-cell">{dateFormat.format(new Date(p.updatedAt))}</td>
                <td className="px-4 py-3">
                  <RowActions product={p} {...actions} />
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Phone */}
      <ul className="flex flex-col gap-3 md:hidden">
        {products.map((p) =>
        <li key={p.id} className="rounded-2xl border border-line bg-white p-4">
            <ProductIdentity product={p} />
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
              <span className="text-sm font-semibold"><Price product={p} /></span>
              <StockIndicator product={p} />
              <StatusBadge status={p.status} />
              {p.pendingRevision && <RevisionBadge />}
            </div>
            <div className="mt-3 border-t border-line pt-3">
              <RowActions product={p} {...actions} />
            </div>
          </li>
        )}
      </ul>
    </>);

}

function ProductIdentity({ product: p }: {product: MerchantProduct;}) {
  const skuLine =
  p.variants.length === 1 ? p.variants[0].sku || 'No SKU yet' : `${p.variants.length} variants`;
  return (
    <div className="flex min-w-0 gap-3">
      <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-tile">
        {p.images[0] ?
        <img src={p.images[0]} alt="" className="h-full w-full object-contain mix-blend-multiply" loading="lazy" /> :
        <ImageOffIcon className="h-5 w-5 text-muted" aria-hidden="true" />}
      </div>
      <div className="min-w-0">
        <Link to={editPath(p)} className="line-clamp-2 font-medium text-ink hover:text-brand-dark hover:underline">
          {p.name}
        </Link>
        <p className="mt-0.5 text-xs text-neutral-600">{skuLine}</p>
        {p.status === 'rejected' && p.moderationNote &&
        <p className="mt-2 flex max-w-sm gap-1.5 rounded-lg bg-red-50 px-2.5 py-1.5 text-xs text-red-800">
            <AlertCircleIcon className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span><span className="font-semibold">Moderator:</span> {p.moderationNote}</span>
          </p>
        }
        {p.revisionRejection &&
        <p className="mt-2 flex max-w-sm gap-1.5 rounded-lg bg-red-50 px-2.5 py-1.5 text-xs text-red-800">
            <AlertCircleIcon className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span><span className="font-semibold">Your changes weren’t approved:</span> {p.revisionRejection.note} The live listing is unchanged.</span>
          </p>
        }
      </div>
    </div>);

}

const secondaryBtn =
'inline-flex h-8 items-center whitespace-nowrap rounded-lg border border-line bg-white px-3 text-xs font-medium text-ink transition-colors duration-150 hover:bg-canvas focus:outline-none focus-visible:ring-2 focus-visible:ring-brand';
const primaryBtn =
'inline-flex h-8 items-center whitespace-nowrap rounded-lg bg-brand-dark px-3 text-xs font-medium text-white transition-colors duration-150 hover:bg-brand focus:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2';

function RowActions({ product: p, onSubmit, onArchive, onRestore }: Actions & {product: MerchantProduct;}) {
  const canSubmit = p.status === 'draft' || p.status === 'rejected';
  return (
    <div className="flex flex-wrap items-center gap-2 md:flex-nowrap md:justify-end">
      {canSubmit &&
      <button type="button" className={primaryBtn} onClick={() => onSubmit(p.id)} aria-label={`Submit ${p.name} for review`}>
          {p.status === 'rejected' ? 'Resubmit' : 'Submit for review'}
        </button>
      }
      <Link to={editPath(p)} className={secondaryBtn} aria-label={`Edit ${p.name}`}>
        Edit
      </Link>
      {p.status === 'archived' ?
      <button type="button" className={secondaryBtn} onClick={() => onRestore(p.id)} aria-label={`Restore ${p.name}`}>
          Restore
        </button> :

      <button type="button" className={secondaryBtn} onClick={() => window.confirm(`Archive “${p.name}”? It comes off sale straight away. You can restore it later, but it will need review again.`) && onArchive(p.id)} aria-label={`Archive ${p.name}`}>
          Archive
        </button>
      }
    </div>);

}
