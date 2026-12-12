import { useState, type ReactNode } from 'react';
import { api, ApiError, errorMessage } from '../../lib/api';
import { useApi } from '../../hooks/useApi';
import { fromListing, type ApiListing } from '../../state/MerchantProductsStore';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AlertTriangleIcon, ArrowLeftIcon, BadgeCheckIcon, ShieldCheckIcon } from 'lucide-react';
import { AdminShell } from '../../components/admin/AdminShell';
import { Pill } from '../../components/merchant/OrderBadges';
import { productContent, type MerchantProduct, type ProductContent } from '../../data/merchantProducts';
import { formatNaira } from '../../lib/format';
import { formatDateTime } from '../../hooks/useNow';
import type { ModerationNotice } from './AdminModeration';

/** GET /admin/moderation/products/:id */
type ApiReview = ApiListing & {
  merchantStatus: string;
  review: {kind: 'new' | 'edit';version: number;changed?: string[];} | null;
};

const checklist = [
'Photos show the actual product described',
'Title and description are accurate and not misleading',
'Item is allowed on WakaTrade and under WhatsApp commerce policy',
'Category is correct',
'Prices look reasonable for the item'];


const rejectReasons = [
'Photos don’t match the product',
'Prohibited or restricted item',
'Misleading title or description',
'Wrong category',
'Price looks wrong',
'Other'];


/** Price moves of this size are flagged for a closer look. */
const BIG_PRICE_CHANGE = 0.3;
const NOTE_MIN = 15;

export function AdminReview() {
  const { id } = useParams();
  const res = useApi<ApiReview>(id ? `/admin/moderation/products/${encodeURIComponent(id)}` : null);

  if (!res.data) {
    return (
      <AdminShell crumbs={[{ label: 'Moderation', to: '/admin/moderation', icon: ShieldCheckIcon }, { label: 'Review' }]}>
        <p className="rounded-2xl border border-line bg-white px-6 py-16 text-center text-sm text-neutral-600" aria-busy={res.loading}>
          {res.loading ? 'Loading listing…' : res.error?.status === 404 ? 'Listing not found.' : res.error?.message}
        </p>
      </AdminShell>);

  }
  const product = fromListing(res.data);

  if (!res.data.review) {
    return (
      <AdminShell crumbs={[{ label: 'Moderation', to: '/admin/moderation', icon: ShieldCheckIcon }, { label: 'Not in queue' }]}>
        <div className="rounded-2xl border border-dashed border-neutral-300 bg-white px-6 py-16 text-center">
          <h1 className="text-lg font-semibold">{product ? 'This listing is no longer awaiting review' : 'Listing not found'}</h1>
          <p className="mt-1 text-sm text-neutral-600">It may have been reviewed already, or the merchant withdrew it.</p>
          <Link to="/admin/moderation" className="mt-5 inline-flex h-9 items-center rounded-lg bg-brand-dark px-4 text-sm font-medium text-white hover:bg-brand">
            Back to queue
          </Link>
        </div>
      </AdminShell>);

  }

  return <ReviewView key={`${product.id}-${res.data.review.version}`} product={product} data={res.data} reload={res.reload} />;
}

function ReviewView({ product: p, data, reload }: {product: MerchantProduct;data: ApiReview;reload: () => Promise<unknown>;}) {
  const navigate = useNavigate();
  const merchant = { name: data.store.name, verified: data.merchantStatus === 'APPROVED', status: data.merchantStatus };
  const isEdit = data.review?.kind === 'edit';
  const version = data.review?.version ?? 0;
  const submittedAt = (isEdit ? data.pendingRevision?.submittedAt : data.submittedAt) ?? data.updatedAt;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const proposed: ProductContent = p.pendingRevision ?? productContent(p);
  const live = productContent(p);

  const [checked, setChecked] = useState<boolean[]>(checklist.map(() => false));
  const [mode, setMode] = useState<'approve' | 'reject'>('approve');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);

  const allChecked = checked.every(Boolean);

  const finish = (notice: string) => navigate('/admin/moderation', { state: { notice } satisfies ModerationNotice });

  /** Decisions name the version reviewed; the server refuses if the merchant changed it since. */
  const decide = async (action: 'approve' | 'reject', body: object, notice: string) => {
    setBusy(true);
    setError('');
    try {
      await api(`/admin/moderation/products/${p.id}/${action}`, { body: { version, ...body } });
      finish(notice);
    } catch (e) {
      setBusy(false);
      if (e instanceof ApiError && e.code === 'CHANGED_SINCE_REVIEW') {
        setError('The merchant changed this listing while you were reviewing it. The latest version is shown now; review it again.');
        void reload();
      } else setError(errorMessage(e));
    }
  };

  const approve = () => {
    if (!allChecked || busy) return;
    void decide('approve', {}, isEdit ? `Changes to “${proposed.name}” approved and now live.` : `“${proposed.name}” approved and published.`);
  };

  const reasonError = tried && !reason ? 'Choose a reason.' : '';
  const noteError = tried && note.trim().length < NOTE_MIN ? `Tell the merchant what to fix (at least ${NOTE_MIN} characters).` : '';

  const reject = () => {
    setTried(true);
    if (!reason || note.trim().length < NOTE_MIN) return;
    const message = reason === 'Other' ? note.trim() : `${reason}. ${note.trim()}`;
    if (busy) return;
    void decide(
      'reject',
      { note: message.slice(0, 500) },
      isEdit ?
      `Changes to “${proposed.name}” rejected. The live listing is unchanged and the merchant has been told why.` :
      `“${proposed.name}” rejected. The merchant has been told why.`
    );
  };

  return (
    <AdminShell crumbs={[{ label: 'Moderation', to: '/admin/moderation', icon: ShieldCheckIcon }, { label: proposed.name }]} wide>
      <Link to="/admin/moderation" className="inline-flex items-center gap-1.5 text-sm text-neutral-600 hover:text-ink">
        <ArrowLeftIcon className="h-4 w-4" aria-hidden="true" />
        Queue
      </Link>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">{proposed.name}</h1>
        {isEdit ? <Pill label="Edit to live listing" tone="blue" /> : <Pill label="New listing" tone="amber" />}
      </div>
      <p className="mt-1 text-sm text-neutral-600">
        Submitted {formatDateTime(submittedAt)} by {merchant.name}
        {isEdit && ' · The current version stays live until you decide.'}
      </p>

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="flex min-w-0 flex-col gap-6">
          {isEdit ? <ChangesCard live={live} proposed={proposed} /> : <ListingCard content={proposed} product={p} />}
        </div>

        <div className="flex flex-col gap-6 lg:sticky lg:top-[100px] lg:self-start">
          <Card title="Merchant">
            <p className="flex items-center gap-1.5 font-medium">
              {merchant.verified && <BadgeCheckIcon className="h-4 w-4 text-brand-dark" aria-hidden="true" />}
              {merchant.name}
            </p>
            <p className="mt-1 text-sm text-neutral-600">
              {merchant.verified ? 'Verified store' : `Store status: ${merchant.status.toLowerCase().replace(/_/g, ' ')} — approve the store before its listings`}
            </p>
          </Card>

          <section className="rounded-2xl border border-line bg-white p-5" aria-labelledby="decision-heading">
            <h2 id="decision-heading" className="text-base font-semibold">Decision</h2>
            {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
            <div className="mt-3 flex gap-1 rounded-xl border border-line p-1" role="group" aria-label="Decision">
              {(['approve', 'reject'] as const).map((m) =>
              <button
                key={m}
                type="button"
                aria-pressed={mode === m}
                onClick={() => setMode(m)}
                className={`h-8 flex-1 rounded-lg text-xs font-medium capitalize focus:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
                mode === m ? m === 'approve' ? 'bg-brand-soft text-brand-dark' : 'bg-red-50 text-red-800' : 'text-neutral-600 hover:bg-canvas'}`
                }>

                  {m}
                </button>
              )}
            </div>

            {mode === 'approve' ?
            <>
                <fieldset className="mt-4">
                  <legend className="text-sm font-medium">Confirm before approving</legend>
                  <div className="mt-2 flex flex-col gap-2.5">
                    {checklist.map((item, i) =>
                  <label key={item} className="flex cursor-pointer items-start gap-2.5 text-sm">
                        <input
                      type="checkbox"
                      checked={checked[i]}
                      onChange={() => setChecked((c) => c.map((v, j) => j === i ? !v : v))}
                      className="mt-0.5 h-4 w-4 accent-brand" />

                        {item}
                      </label>
                  )}
                  </div>
                </fieldset>
                <button
                type="button"
                onClick={approve}
                disabled={!allChecked || busy}
                className="mt-5 h-10 w-full rounded-lg bg-brand-dark text-sm font-medium text-white hover:bg-brand disabled:cursor-not-allowed disabled:opacity-50">

                  {isEdit ? 'Approve changes' : 'Approve and publish'}
                </button>
                {!allChecked && <p className="mt-2 text-xs text-neutral-600">Tick every check to approve.</p>}
              </> :

            <>
                <div className="mt-4">
                  <label htmlFor="reject-reason" className="text-sm font-medium">Reason</label>
                  <select
                  id="reject-reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  aria-invalid={reasonError ? true : undefined}
                  aria-describedby={reasonError ? 'reject-reason-error' : undefined}
                  className="mt-1.5 h-10 w-full rounded-lg border border-line bg-white px-3 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20">

                    <option value="">Choose a reason</option>
                    {rejectReasons.map((r) =>
                  <option key={r}>{r}</option>
                  )}
                  </select>
                  {reasonError && <p id="reject-reason-error" className="mt-1.5 text-sm text-red-700">{reasonError}</p>}
                </div>
                <div className="mt-4">
                  <label htmlFor="reject-note" className="text-sm font-medium">What should the merchant fix?</label>
                  <textarea
                  id="reject-note"
                  rows={4}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  aria-invalid={noteError ? true : undefined}
                  aria-describedby={`reject-note-hint${noteError ? ' reject-note-error' : ''}`}
                  className="mt-1.5 w-full rounded-lg border border-line bg-white px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20" />

                  {noteError && <p id="reject-note-error" className="mt-1.5 text-sm text-red-700">{noteError}</p>}
                  <p id="reject-note-hint" className="mt-1.5 text-xs text-neutral-600">
                    The merchant sees this exactly as written.{isEdit && ' Their live listing stays as it is.'}
                  </p>
                </div>
                <button
                type="button"
                onClick={reject}
                className="mt-5 h-10 w-full rounded-lg bg-red-700 text-sm font-medium text-white hover:bg-red-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-400 focus-visible:ring-offset-2">

                  {isEdit ? 'Reject changes' : 'Reject listing'}
                </button>
              </>
            }
            <p className="mt-4 border-t border-line pt-3 text-xs text-neutral-600">Your decision is recorded in the audit log with your name.</p>
          </section>
        </div>
      </div>
    </AdminShell>);

}

function Card({ title, children }: {title: string;children: ReactNode;}) {
  return (
    <section className="rounded-2xl border border-line bg-white p-5">
      <h2 className="text-base font-semibold">{title}</h2>
      <div className="mt-3">{children}</div>
    </section>);

}

function Photos({ images, label }: {images: string[];label: string;}) {
  if (!images.length) return <p className="text-sm text-red-700">No photos</p>;
  return (
    <ul className="flex flex-wrap gap-2" aria-label={label}>
      {images.map((src, i) =>
      <li key={src} className="h-24 w-24 overflow-hidden rounded-lg border border-line bg-tile">
          <img src={src} alt={`${label} ${i + 1}`} className="h-full w-full object-contain mix-blend-multiply" />
        </li>
      )}
    </ul>);

}

function ListingCard({ content: c, product: p }: {content: ProductContent;product: MerchantProduct;}) {
  return (
    <Card title="Listing as submitted">
      <Photos images={c.images} label="Photo" />
      <dl className="mt-5 grid gap-4 text-sm sm:grid-cols-[140px_1fr]">
        <dt className="text-neutral-600">Title</dt>
        <dd className="font-medium">{c.name}</dd>
        <dt className="text-neutral-600">Category</dt>
        <dd>{c.category || <span className="text-red-700">None</span>}</dd>
        <dt className="text-neutral-600">Description</dt>
        <dd className="whitespace-pre-line text-neutral-800">{c.description}</dd>
      </dl>
      <h3 className="mt-6 text-sm font-semibold">Variants</h3>
      <div className="mt-2 overflow-x-auto rounded-xl border border-line">
        <table className="w-full text-left text-sm">
          <thead className="bg-canvas text-xs text-neutral-600">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">Option</th>
              <th scope="col" className="px-3 py-2 font-medium">SKU</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">Price</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">Stock</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {p.variants.map((v) =>
            <tr key={v.id}>
                <td className="px-3 py-2">{v.name || '—'}</td>
                <td className="px-3 py-2 font-mono text-xs">{v.sku}</td>
                <td className="px-3 py-2 text-right tabular-nums">{formatNaira(v.price)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{v.stock}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </Card>);

}

function ChangesCard({ live, proposed }: {live: ProductContent;proposed: ProductContent;}) {
  const rows: {label: string;before: ReactNode;after: ReactNode;changed: boolean;}[] = [
  { label: 'Title', before: live.name, after: proposed.name, changed: live.name !== proposed.name },
  { label: 'Category', before: live.category, after: proposed.category, changed: live.category !== proposed.category },
  { label: 'Description', before: live.description, after: proposed.description, changed: live.description !== proposed.description },
  {
    label: 'Photos',
    before: <Photos images={live.images} label="Current photo" />,
    after: <Photos images={proposed.images} label="Proposed photo" />,
    changed: JSON.stringify(live.images) !== JSON.stringify(proposed.images)
  }];

  const changedCount = rows.filter((r) => r.changed).length;

  const liveById = new Map(live.variants.map((v) => [v.id, v]));
  const proposedIds = new Set(proposed.variants.map((v) => v.id));
  const removed = live.variants.filter((v) => !proposedIds.has(v.id));

  return (
    <Card title="Proposed changes">
      <p className="text-sm text-neutral-600">
        Changed fields are highlighted. {changedCount === 0 && 'Only variants changed.'}
      </p>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-neutral-600">
            <tr>
              <th scope="col" className="w-28 py-2 pr-3 font-medium">Field</th>
              <th scope="col" className="py-2 pr-3 font-medium">Live now</th>
              <th scope="col" className="py-2 font-medium">Proposed</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line align-top">
            {rows.map((r) =>
            <tr key={r.label} className={r.changed ? 'bg-amber-50/60' : ''}>
                <th scope="row" className="py-3 pr-3 font-medium">
                  {r.label}
                  {r.changed && <span className="mt-0.5 block text-[11px] font-semibold uppercase tracking-wide text-amber-800">Changed</span>}
                </th>
                <td className={`py-3 pr-3 ${r.changed ? 'text-neutral-500' : 'text-neutral-800'}`}>{r.before}</td>
                <td className="py-3 text-neutral-900">{r.changed ? r.after : <span className="text-neutral-500">No change</span>}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <h3 className="mt-6 text-sm font-semibold">Variants and prices</h3>
      <div className="mt-2 overflow-x-auto rounded-xl border border-line">
        <table className="w-full text-left text-sm">
          <thead className="bg-canvas text-xs text-neutral-600">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">Option</th>
              <th scope="col" className="px-3 py-2 font-medium">SKU</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">Live price</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">Proposed</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {proposed.variants.map((v) => {
              const before = liveById.get(v.id);
              const change = before ? (v.price - before.price) / before.price : 0;
              const big = Math.abs(change) >= BIG_PRICE_CHANGE;
              const changed = !before || before.price !== v.price || before.sku !== v.sku || before.name !== v.name;
              return (
                <tr key={v.id} className={changed ? 'bg-amber-50/60' : ''}>
                  <td className="px-3 py-2">
                    {v.name || '—'}
                    {!before && <span className="ml-1.5 text-[11px] font-semibold uppercase text-amber-800">New</span>}
                    {before && before.name !== v.name && <span className="block text-xs text-neutral-500">was {before.name || '—'}</span>}
                  </td>
                  <td className="px-3 py-2 font-mono text-xs">
                    {v.sku}
                    {before && before.sku !== v.sku && <span className="block text-neutral-500">was {before.sku}</span>}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-neutral-600">{before ? formatNaira(before.price) : '—'}</td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    <span className={before && before.price !== v.price ? 'font-semibold' : ''}>{formatNaira(v.price)}</span>
                    {before && before.price !== v.price &&
                    <span className={`block text-xs ${big ? 'font-medium text-red-700' : 'text-neutral-600'}`}>
                        {big && <AlertTriangleIcon className="mr-1 inline h-3 w-3 align-[-1px]" aria-hidden="true" />}
                        {change > 0 ? '+' : '−'}
                        {Math.abs(Math.round(change * 100))}%
                      </span>
                    }
                  </td>
                </tr>);

            })}
            {removed.map((v) =>
            <tr key={v.id} className="bg-red-50/60 text-neutral-500 line-through">
                <td className="px-3 py-2">{v.name || '—'} <span className="ml-1 text-[11px] font-semibold uppercase text-red-700 no-underline">Removed</span></td>
                <td className="px-3 py-2 font-mono text-xs">{v.sku}</td>
                <td className="px-3 py-2 text-right tabular-nums">{formatNaira(v.price)}</td>
                <td className="px-3 py-2 text-right">—</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-neutral-600">Stock isn’t moderated; merchants update it directly.</p>
    </Card>);

}
