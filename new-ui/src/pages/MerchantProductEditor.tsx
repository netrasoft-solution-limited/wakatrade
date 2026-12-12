import { useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AlertCircleIcon, ArrowLeftIcon, ImagePlusIcon, InfoIcon, PackageIcon, PlusIcon, StarIcon, Trash2Icon, XIcon } from 'lucide-react';
import { PortalSidebar } from '../components/portal/PortalSidebar';
import { PortalHeader } from '../components/portal/PortalHeader';
import { RevisionBadge, StatusBadge } from '../components/merchant/Badges';
import { formatDateTime } from '../hooks/useNow';
import { productContent, type MerchantProduct } from '../data/merchantProducts';
import { api, ApiError, errorMessage, toKobo } from '../lib/api';
import { useMerchantStore, type ProductInput } from '../state/MerchantProductsStore';
import {
  LIMITS,
  fieldIds,
  normaliseSku,
  parseWhole,
  validateProduct,
  type FormErrors,
  type ProductDraft,
  type SaveMode,
  type VariantDraft } from
'../lib/productValidation';

export type ListNotice = {notice: string;};

const newKey = () => crypto.randomUUID();
const emptyVariant = (): VariantDraft => ({ key: newKey(), name: '', sku: '', price: '', stock: '' });

/** Loads the merchant's latest edits: a pending revision if there is one, with live stock. */
function toDraft(p?: MerchantProduct): ProductDraft {
  if (!p) return { name: '', description: '', category: '', images: [], lowStockAt: '5', variants: [emptyVariant()] };
  const content = p.pendingRevision ?? productContent(p);
  const liveStock = new Map(p.variants.map((v) => [v.id, v.stock]));
  return {
    name: content.name,
    description: content.description,
    category: content.category,
    images: [...content.images],
    lowStockAt: String(p.lowStockAt),
    variants: content.variants.map((v) => ({
      key: v.id,
      // Variants only in the pending revision have a local id ("new-…"), not a server one.
      id: v.id.startsWith('new-') ? undefined : v.id,
      name: v.name,
      sku: v.sku,
      price: String(v.price),
      stock: String(liveStock.get(v.id) ?? p.pendingRevision?.newVariantStock?.[v.id] ?? 0)
    }))
  };
}

/** The form as the API expects it (backend ProductInput). Stock is sent with what the form loaded. */
function toInput(d: ProductDraft, existing: MerchantProduct | undefined, categorySlug: string | undefined, mode: SaveMode): ProductInput {
  const liveStock = new Map(existing?.variants.map((v) => [v.id, v.stock]));
  return {
    name: d.name.trim(),
    description: d.description.trim(),
    ...(categorySlug ? { category: categorySlug } : {}),
    images: d.images,
    variants: d.variants.map((v) => {
      const stock = parseWhole(v.stock) ?? 0;
      const seen = v.id ? liveStock.get(v.id) : undefined;
      return {
        ...(v.id ? { id: v.id } : {}),
        name: d.variants.length > 1 ? v.name.trim() : '',
        sku: normaliseSku(v.sku),
        priceKobo: toKobo(parseWhole(v.price) ?? 0),
        stock,
        // Only the difference is applied, so units sold while editing aren't lost.
        ...(seen !== undefined ? { stockSeen: seen } : {})
      };
    }),
    lowStockAt: parseWhole(d.lowStockAt) ?? 5,
    submit: mode === 'submit'
  };
}

/** API field paths (name, variants[0].priceKobo…) → this form's field ids. */
function mapServerErrors(e: ApiError, d: ProductDraft): FormErrors {
  const out: FormErrors = {};
  for (const [path, msg] of Object.entries(e.fieldErrors)) {
    const m = path.match(/^variants\[(\d+)\]\.(\w+)$/);
    if (m) {
      const v = d.variants[Number(m[1])];
      const field = m[2] === 'priceKobo' ? 'price' : m[2] as 'name' | 'sku' | 'stock';
      if (v) out[fieldIds.variant(v.key, field)] = msg;
    } else if (path.startsWith('images')) out[fieldIds.images] = msg;else
    if (path in fieldIds) out[fieldIds[path as 'name' | 'description' | 'category' | 'lowStockAt']] = msg;else
    out[fieldIds.name] = msg;
  }
  return out;
}

export function MerchantProductEditor() {
  const { id } = useParams();
  const { products, loading } = useMerchantStore();
  const existing = id ? products.find((p) => p.id === id) : undefined;

  if (id && !existing && loading) {
    return (
      <Shell crumb="Edit product">
        <p className="rounded-2xl border border-line bg-white px-6 py-16 text-center text-sm text-neutral-600" aria-busy="true">Loading product…</p>
      </Shell>);

  }

  if (id && !existing) {
    return (
      <Shell crumb="Not found">
        <div className="rounded-2xl border border-dashed border-neutral-300 bg-white px-6 py-16 text-center">
          <h1 className="text-lg font-semibold">Product not found</h1>
          <p className="mt-1 text-sm text-neutral-600">It may have been removed, or the link is wrong.</p>
          <Link to="/merchant/products" className="mt-5 inline-flex h-9 items-center rounded-lg bg-brand-dark px-4 text-sm font-medium text-white hover:bg-brand">
            Back to products
          </Link>
        </div>
      </Shell>);

  }

  // Keyed so switching between products resets the form.
  return <EditorForm key={existing?.id ?? 'new'} existing={existing} />;
}

function Shell({ crumb, children }: {crumb: string;children: ReactNode;}) {
  return (
    <div className="flex min-h-screen w-full bg-canvas font-sans text-ink">
      <PortalSidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <PortalHeader crumbs={[{ label: 'Products', to: '/merchant/products', icon: PackageIcon }, { label: crumb }]} />
        <main className="mx-auto w-full max-w-3xl flex-1 p-4 pb-32 sm:p-6 sm:pb-32">{children}</main>
      </div>
    </div>);

}

function EditorForm({ existing }: {existing?: MerchantProduct;}) {
  const navigate = useNavigate();
  const { products, save: saveToServer, categories } = useMerchantStore();
  const [serverErrors, setServerErrors] = useState<FormErrors>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [draft, setDraft] = useState<ProductDraft>(() => toDraft(existing));
  const [attempted, setAttempted] = useState<SaveMode | null>(null);
  const [imageError, setImageError] = useState('');
  const summaryRef = useRef<HTMLDivElement>(null);

  const isNew = !existing;
  const isPublished = existing?.status === 'published';
  // Listings already published or in review can't drop back to draft from here.
  const isLive = isPublished || existing?.status === 'pending_review';

  const otherSkus = useMemo(
    () => new Set(products.filter((p) => p.id !== existing?.id).flatMap((p) => p.variants.map((v) => normaliseSku(v.sku)))),
    [products, existing?.id]
  );

  // Errors appear after the first save attempt, then update as the merchant types.
  const errors: FormErrors = attempted ? { ...serverErrors, ...validateProduct(draft, attempted, otherSkus) } : {};
  // Upload problems (wrong type, too big) are shown next to the photos only.
  const errorList = Object.entries(errors);

  const set = <K extends keyof ProductDraft,>(key: K, value: ProductDraft[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const setVariant = (key: string, field: keyof Omit<VariantDraft, 'key' | 'id'>, value: string) =>
  setDraft((d) => ({ ...d, variants: d.variants.map((v) => v.key === key ? { ...v, [field]: value } : v) }));

  const save = async (mode: SaveMode) => {
    setAttempted(mode);
    setServerErrors({});
    setSaveError('');
    const errs = validateProduct(draft, mode, otherSkus);
    if (Object.keys(errs).length > 0) {
      // Wait for the summary to render, then move focus to it.
      requestAnimationFrame(() => summaryRef.current?.focus());
      return;
    }
    const categorySlug = categories.find((c) => c.name === draft.category)?.slug;
    setSaving(true);
    try {
      // The server decides what happens: drafts are saved in place; on a live
      // listing stock applies now and content goes to review (PRD §8.3).
      const saved = await saveToServer(existing?.id, toInput(draft, existing, categorySlug, mode));
      const name = saved.name;
      const notice =
      isPublished ?
      saved.pendingRevision ?
      `Changes to “${name}” were sent for review. The current listing stays live until they’re approved.` :
      `“${name}” was updated.` :
      saved.status === 'PENDING_REVIEW' ?
      `“${name}” was sent for review. We’ll let you know when it’s approved.` :
      `“${name}” was saved as a draft.`;
      navigate('/merchant/products', { state: { notice } satisfies ListNotice });
    } catch (e) {
      if (e instanceof ApiError && e.code === 'VALIDATION') {
        setServerErrors(mapServerErrors(e, draft));
      } else {
        setSaveError(errorMessage(e));
      }
      requestAnimationFrame(() => summaryRef.current?.focus());
    } finally {
      setSaving(false);
    }
  };

  return (
    <Shell crumb={isNew ? 'Add product' : 'Edit product'}>
      <Link to="/merchant/products" className="inline-flex items-center gap-1.5 text-sm text-neutral-600 hover:text-ink">
        <ArrowLeftIcon className="h-4 w-4" aria-hidden="true" />
        Products
      </Link>

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">{isNew ? 'Add product' : 'Edit product'}</h1>
        {existing && <StatusBadge status={existing.status} />}
        {existing?.pendingRevision && <RevisionBadge />}
      </div>
      <p className="mt-1 text-sm text-neutral-600">
        {isPublished ?
        'Stock changes apply straight away. Other changes are checked by WakaTrade, and customers keep seeing the current listing until they’re approved.' :
        isLive ?
        'This listing is waiting for review. Saving replaces what was submitted.' :
        'Save a draft at any time. Submit for review when the listing is complete.'}
      </p>

      {existing?.pendingRevision &&
      <div className="mt-5 flex gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <InfoIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p>
            You’re editing your changes sent for review on {formatDateTime(existing.pendingRevision.submittedAt)}. Customers still see the
            listing as it was before.
          </p>
        </div>
      }

      {existing?.revisionRejection && !existing.pendingRevision &&
      <div className="mt-5 flex gap-2.5 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <AlertCircleIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p>
            <span className="font-semibold">Your last changes weren’t approved:</span> {existing.revisionRejection.note} Customers still see the
            listing below. Make the fix and save again to resubmit.
          </p>
        </div>
      }

      {existing?.status === 'rejected' && existing.moderationNote &&
      <div className="mt-5 flex gap-2.5 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <AlertCircleIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p>
            <span className="font-semibold">Why this listing was rejected:</span> {existing.moderationNote} Fix the issue, then resubmit.
          </p>
        </div>
      }

      {saveError &&
      <p ref={errorList.length ? undefined : summaryRef} tabIndex={-1} role="alert" className="mt-5 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 focus:outline-none">
          {saveError}
        </p>
      }

      {errorList.length > 0 &&
      <div
        ref={summaryRef}
        tabIndex={-1}
        role="alert"
        className="mt-5 rounded-xl border border-red-200 bg-white p-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-400">

          <h2 className="flex items-center gap-2 text-sm font-semibold text-red-800">
            <AlertCircleIcon className="h-4 w-4" aria-hidden="true" />
            {errorList.length === 1 ? 'Fix 1 problem' : `Fix ${errorList.length} problems`} before {attempted === 'submit' ? 'submitting' : 'saving'}
          </h2>
          <ul className="mt-2 list-disc space-y-1 pl-9 text-sm text-red-800">
            {errorList.map(([field, message]) =>
          <li key={field}>
                <a
              href={`#${field}`}
              onClick={(e) => {
                e.preventDefault();
                document.getElementById(field)?.focus();
              }}
              className="underline underline-offset-2 hover:text-red-950">

                  {message}
                </a>
              </li>
          )}
          </ul>
        </div>
      }

      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!saving) void save('submit');
        }}
        className="mt-6 flex flex-col gap-6">

        <Card title="Details">
          <Field id={fieldIds.name} label="Product name" error={errors[fieldIds.name]} hint="Include brand, model and key detail, e.g. “Oraimo FreePods 4 Wireless Earbuds”.">
            {(a) =>
            <input {...a} value={draft.name} onChange={(e) => set('name', e.target.value)} maxLength={LIMITS.nameMax + 20} className={inputCls(a)} />
            }
          </Field>

          <Field
            id={fieldIds.description}
            label="Description"
            error={errors[fieldIds.description]}
            hint={`What it is, what’s in the box, and anything a buyer should know. ${draft.description.trim().length}/${LIMITS.descriptionMax}`}>

            {(a) =>
            <textarea {...a} rows={5} value={draft.description} onChange={(e) => set('description', e.target.value)} className={`${inputCls(a)} h-auto py-2.5`} />
            }
          </Field>

          <Field id={fieldIds.category} label="Category" error={errors[fieldIds.category]}>
            {(a) =>
            <select {...a} value={draft.category} onChange={(e) => set('category', e.target.value)} className={inputCls(a)}>
                <option value="">Choose a category</option>
                {categories.map((x) => x.name).map((c) =>
              <option key={c} value={c}>{c}</option>
              )}
              </select>
            }
          </Field>
        </Card>

        <ImagesCard
          images={draft.images}
          error={imageError || errors[fieldIds.images]}
          onChange={(images) => set('images', images)}
          onError={setImageError} />


        <Card
          title="Variants, price and stock"
          description="Add a variant for each option a buyer can choose, such as colour or size. Each needs its own SKU, price and stock.">

          <ul id={fieldIds.variants} className="flex flex-col gap-4">
            {draft.variants.map((v, i) =>
            <li key={v.key} className="rounded-xl border border-line p-4">
                <div className="mb-3 flex items-center justify-between">
                  <p className="text-sm font-semibold">{draft.variants.length > 1 ? `Variant ${i + 1}` : 'Price and stock'}</p>
                  {draft.variants.length > 1 &&
                <button
                  type="button"
                  onClick={() => set('variants', draft.variants.filter((x) => x.key !== v.key))}
                  aria-label={`Remove variant ${i + 1}`}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-neutral-600 hover:bg-red-50 hover:text-red-700">

                      <Trash2Icon className="h-4 w-4" aria-hidden="true" />
                    </button>
                }
                </div>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {draft.variants.length > 1 &&
                <Field id={fieldIds.variant(v.key, 'name')} label="Variant name" error={errors[fieldIds.variant(v.key, 'name')]} compact>
                      {(a) =>
                  <input {...a} value={v.name} onChange={(e) => setVariant(v.key, 'name', e.target.value)} placeholder="e.g. Black / Large" className={inputCls(a)} />
                  }
                    </Field>
                }
                  <Field id={fieldIds.variant(v.key, 'sku')} label="SKU" error={errors[fieldIds.variant(v.key, 'sku')]} compact>
                    {(a) =>
                  <input
                    {...a}
                    value={v.sku}
                    onChange={(e) => setVariant(v.key, 'sku', e.target.value)}
                    autoCapitalize="characters"
                    spellCheck={false}
                    placeholder="e.g. OR-FP4-BLK"
                    className={`${inputCls(a)} uppercase placeholder:normal-case`} />

                  }
                  </Field>
                  <Field id={fieldIds.variant(v.key, 'price')} label="Price" error={errors[fieldIds.variant(v.key, 'price')]} compact>
                    {(a) =>
                  <div className="relative">
                        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-neutral-600" aria-hidden="true">₦</span>
                        <input
                      {...a}
                      inputMode="numeric"
                      value={v.price}
                      onChange={(e) => setVariant(v.key, 'price', e.target.value)}
                      placeholder="0"
                      className={`${inputCls(a)} pl-7`} />

                      </div>
                  }
                  </Field>
                  <Field id={fieldIds.variant(v.key, 'stock')} label="Quantity in stock" error={errors[fieldIds.variant(v.key, 'stock')]} compact>
                    {(a) =>
                  <input {...a} inputMode="numeric" value={v.stock} onChange={(e) => setVariant(v.key, 'stock', e.target.value)} placeholder="0" className={inputCls(a)} />
                  }
                  </Field>
                </div>
              </li>
            )}
          </ul>

          {draft.variants.length < LIMITS.variantsMax &&
          <button
            type="button"
            onClick={() => set('variants', [...draft.variants, emptyVariant()])}
            className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-lg border border-dashed border-neutral-300 px-3 text-sm font-medium text-ink hover:border-brand hover:text-brand-dark">

              <PlusIcon className="h-4 w-4" aria-hidden="true" />
              Add variant
            </button>
          }

          <div className="mt-6 border-t border-line pt-5">
            <Field
              id={fieldIds.lowStockAt}
              label="Low-stock alert"
              error={errors[fieldIds.lowStockAt]}
              hint="We’ll flag this product when total stock across all variants falls to this number.">

              {(a) =>
              <input {...a} inputMode="numeric" value={draft.lowStockAt} onChange={(e) => set('lowStockAt', e.target.value)} className={`${inputCls(a)} max-w-[140px]`} />
              }
            </Field>
          </div>
        </Card>

        {/* Sticky action bar */}
        <div className="fixed inset-x-0 bottom-16 z-10 border-t border-line bg-white/95 backdrop-blur md:bottom-0 md:left-[88px]">
          <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-end gap-2 px-4 py-3 sm:px-6">
            <Link to="/merchant/products" className="mr-auto inline-flex h-10 items-center px-2 text-sm font-medium text-neutral-600 hover:text-ink">
              Cancel
            </Link>
            {!isLive &&
            <button
              type="button"
              onClick={() => void save('draft')}
              disabled={saving}
              className="h-10 rounded-lg disabled:opacity-60 border border-line bg-white px-4 text-sm font-medium text-ink hover:bg-canvas focus:outline-none focus-visible:ring-2 focus-visible:ring-brand">

                Save draft
              </button>
            }
            <button
              type="submit"
              disabled={saving}
              aria-busy={saving}
              className="h-10 rounded-lg disabled:opacity-60 bg-brand-dark px-4 text-sm font-medium text-white hover:bg-brand focus:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2">

              {isPublished ? 'Save changes' : isLive ? 'Update submission' : existing?.status === 'rejected' ? 'Resubmit for review' : 'Submit for review'}
            </button>
          </div>
        </div>
      </form>
    </Shell>);

}

/* ---------- Images ---------- */

/**
 * Quick check before uploading. Some browsers and apps report no type (or a
 * generic one) for perfectly good photos, so fall back to the file name; the
 * server reads the file itself and has the final say.
 */
function looksLikePhoto(f: File) {
  if (LIMITS.imageTypes.includes(f.type)) return true;
  const generic = !f.type || f.type === 'application/octet-stream';
  return generic && /\.(jpe?g|png|webp)$/i.test(f.name);
}

function ImagesCard({
  images,
  error,
  onChange,
  onError




}: {images: string[];error?: string;onChange: (images: string[]) => void;onError: (message: string) => void;}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(0);
  // Uploads finish after the user may have removed or reordered photos: add to the latest list.
  const latest = useRef(images);
  latest.current = images;

  const addFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    const room = LIMITS.imagesMax - images.length - uploading;
    const accepted: File[] = [];
    const problems: string[] = [];
    Array.from(files).forEach((f) => {
      if (!looksLikePhoto(f)) problems.push(`${f.name} isn’t a JPG, PNG or WebP image.`);else
      if (f.size > LIMITS.imageBytesMax) problems.push(`${f.name} is larger than 5 MB.`);else
      if (accepted.length >= room) problems.push(`You can add up to ${LIMITS.imagesMax} photos.`);else
      accepted.push(f);
    });
    if (inputRef.current) inputRef.current.value = '';
    onError([...new Set(problems)].join(' '));
    // One at a time, so a slow connection still shows steady progress.
    for (const f of accepted) {
      setUploading((n) => n + 1);
      try {
        const form = new FormData();
        form.append('file', f);
        const { url } = await api<{url: string;}>('/merchant/uploads/images', { body: form });
        onChange([...latest.current, url]);
      } catch (e) {
        problems.push(`${f.name}: ${errorMessage(e)}`);
        onError([...new Set(problems)].join(' '));
      } finally {
        setUploading((n) => n - 1);
      }
    }
  };

  const errorId = `${fieldIds.images}-error`;

  return (
    <Card title="Photos" description={`Up to ${LIMITS.imagesMax} photos of the actual product, JPG, PNG or WebP, 5 MB each. The first photo is the cover.`}>
      {images.length > 0 &&
      <ul className="mb-4 grid grid-cols-3 gap-3 sm:grid-cols-4">
          {images.map((src, i) =>
        <li key={src} className="group relative aspect-square overflow-hidden rounded-xl border border-line bg-tile">
              <img src={src} alt={`Product photo ${i + 1}`} className="h-full w-full object-contain mix-blend-multiply" />
              {i === 0 ?
          <span className="absolute left-1.5 top-1.5 rounded-md bg-ink/85 px-1.5 py-0.5 text-[10px] font-semibold text-white">Cover</span> :

          <button
            type="button"
            onClick={() => onChange([src, ...images.filter((x) => x !== src)])}
            aria-label={`Make photo ${i + 1} the cover`}
            title="Make cover"
            className="absolute left-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-md bg-white/90 text-ink shadow-sm hover:bg-white">

                  <StarIcon className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
          }
              <button
            type="button"
            onClick={() => onChange(images.filter((x) => x !== src))}
            aria-label={`Remove photo ${i + 1}`}
            className="absolute right-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-md bg-white/90 text-ink shadow-sm hover:bg-red-50 hover:text-red-700">

                <XIcon className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </li>
        )}
        </ul>
      }

      {images.length + uploading < LIMITS.imagesMax &&
      <label
        className={`flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-4 py-8 text-center transition-colors focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/20 hover:border-brand ${
        error ? 'border-red-300 bg-red-50/40' : 'border-neutral-300'}`
        }
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          void addFiles(e.dataTransfer.files);
        }}>

          <ImagePlusIcon className="h-6 w-6 text-neutral-600" aria-hidden="true" />
          <span className="text-sm font-medium text-ink">
            <span className="text-brand-dark underline underline-offset-2">Choose photos</span> or drag them here
          </span>
          <span className="text-xs text-neutral-600">{images.length}/{LIMITS.imagesMax} added</span>
          <input
          ref={inputRef}
          id={fieldIds.images}
          type="file"
          multiple
          accept={LIMITS.imageTypes.join(',')}
          onChange={(e) => void addFiles(e.target.files)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          className="sr-only" />

        </label>
      }

      {error &&
      <p id={errorId} className="mt-2 flex items-start gap-1.5 text-sm text-red-700">
          <AlertCircleIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {error}
        </p>
      }
      {uploading > 0 &&
      <p role="status" className="mt-3 text-sm text-neutral-700" aria-live="polite">
          Uploading {uploading === 1 ? '1 photo' : `${uploading} photos`}… keep this page open.
        </p>
      }
    </Card>);

}

/* ---------- Form building blocks ---------- */

function Card({ title, description, children }: {title: string;description?: string;children: ReactNode;}) {
  return (
    <section className="rounded-2xl border border-line bg-white p-5 sm:p-6">
      <h2 className="text-base font-semibold">{title}</h2>
      {description && <p className="mt-1 text-sm text-neutral-600">{description}</p>}
      <div className="mt-5 flex flex-col gap-5">{children}</div>
    </section>);

}

type ControlAttrs = {id: string;'aria-invalid'?: true;'aria-describedby'?: string;};

function Field({
  id,
  label,
  hint,
  error,
  compact,
  children






}: {id: string;label: string;hint?: string;error?: string;compact?: boolean;children: (attrs: ControlAttrs) => ReactNode;}) {
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(' ') || undefined;
  return (
    <div>
      <label htmlFor={id} className={`block font-medium text-ink ${compact ? 'text-xs' : 'text-sm'}`}>
        {label}
      </label>
      <div className="mt-1.5">{children({ id, 'aria-invalid': error ? true : undefined, 'aria-describedby': describedBy })}</div>
      {error &&
      <p id={errorId} className="mt-1.5 flex items-start gap-1.5 text-sm text-red-700">
          <AlertCircleIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {error}
        </p>
      }
      {hint &&
      <p id={hintId} className="mt-1.5 text-xs text-neutral-600">
          {hint}
        </p>
      }
    </div>);

}

function inputCls(a: ControlAttrs) {
  return `h-10 w-full rounded-lg border bg-white px-3 text-sm text-ink placeholder:text-neutral-400 focus:outline-none focus:ring-2 ${
  a['aria-invalid'] ? 'border-red-400 focus:border-red-500 focus:ring-red-200' : 'border-line focus:border-brand focus:ring-brand/20'}`;
}
