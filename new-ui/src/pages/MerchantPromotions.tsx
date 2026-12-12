import { useState, type ReactNode } from 'react';
import { PlusIcon, TagIcon } from 'lucide-react';
import { PortalHeader } from '../components/portal/PortalHeader';
import { PortalSidebar } from '../components/portal/PortalSidebar';
import { LoadProblem } from '../components/storefront/LoadState';
import { useApi } from '../hooks/useApi';
import { api, errorMessage, naira } from '../lib/api';
import { formatNaira } from '../lib/format';

type Status = 'ACTIVE' | 'SCHEDULED' | 'PAUSED' | 'ENDED' | 'USED_UP';
type Type = 'PERCENT' | 'FIXED' | 'FREE_DELIVERY';
type Promotion = {
  id: string;
  name: string;
  code: string | null;
  automatic: boolean;
  type: Type;
  label: string;
  startsAt: string;
  endsAt: string | null;
  totalLimit: number | null;
  perCustomerLimit: number | null;
  usedCount: number;
  active: boolean;
  status: Status;
  results: {orders: number;discountKobo: number;salesKobo: number;};
};

const STATUS: Record<Status, {text: string;cls: string;}> = {
  ACTIVE: { text: 'Running', cls: 'bg-emerald-50 text-emerald-800' },
  SCHEDULED: { text: 'Scheduled', cls: 'bg-sky-50 text-sky-800' },
  PAUSED: { text: 'Paused', cls: 'bg-amber-50 text-amber-800' },
  ENDED: { text: 'Ended', cls: 'bg-canvas text-neutral-600' },
  USED_UP: { text: 'Fully used', cls: 'bg-canvas text-neutral-600' }
};

const date = (iso: string) => new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' });

/** Seller Centre → Promotions: store-funded discounts, as a code or automatic at checkout. */
export function MerchantPromotions() {
  const res = useApi<Promotion[]>('/merchant/promotions');
  const me = useApi<{you: {role: 'OWNER' | 'STAFF';};}>('/merchant/settings');
  const owner = me.data?.you.role === 'OWNER';
  const [creating, setCreating] = useState(false);
  const list = res.data;

  return (
    <div className="flex min-h-screen w-full bg-canvas font-sans text-ink">
      <PortalSidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <PortalHeader crumbs={[{ label: 'Promotions', icon: TagIcon }]} />
        <main className="mx-auto w-full max-w-5xl flex-1 p-4 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight">Promotions</h1>
              <p className="mt-1 max-w-2xl text-sm text-neutral-600">Discounts your store pays for. Share a code with customers, or make an offer that applies automatically at checkout on the website and WhatsApp. WakaTrade’s commission is charged on the discounted price.</p>
            </div>
            {owner && !creating &&
            <button type="button" onClick={() => setCreating(true)} className="flex h-9 items-center gap-1.5 rounded-lg bg-brand-dark px-3 text-sm font-medium text-white hover:bg-brand">
                <PlusIcon className="h-4 w-4" aria-hidden="true" /> New promotion
              </button>
            }
          </div>
          {me.data && !owner && <p className="mt-3 text-sm text-neutral-600">Only the store owner can create or change promotions.</p>}

          {creating && <CreateForm onCancel={() => setCreating(false)} onCreated={() => {setCreating(false);void res.reload();}} />}

          <div className="mt-6">
            {res.error ?
            <LoadProblem error={res.error} onRetry={() => void res.reload()} /> :
            !list ?
            <p className="rounded-2xl border border-line bg-white px-6 py-16 text-center text-sm text-neutral-600" aria-busy="true">Loading…</p> :
            list.length === 0 ?
            <div className="flex flex-col items-center rounded-2xl border border-dashed border-neutral-300 bg-white px-6 py-16 text-center">
                <TagIcon className="h-10 w-10 text-muted" aria-hidden="true" />
                <p className="mt-3 text-sm text-neutral-600">No promotions yet. Try free delivery over a minimum spend, or a code for your WhatsApp customers.</p>
              </div> :

            <ul className="flex flex-col gap-3">
                {list.map((p) => <PromotionCard key={p.id} p={p} owner={owner} onChanged={() => void res.reload()} />)}
              </ul>
            }
          </div>
        </main>
      </div>
    </div>);

}

function PromotionCard({ p, owner, onChanged }: {p: Promotion;owner: boolean;onChanged: () => void;}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const st = STATUS[p.status];
  const toggle = () => {
    setBusy(true);
    setError('');
    api(`/merchant/promotions/${p.id}`, { method: 'PATCH', body: { active: !p.active } }).
    then(onChanged).
    catch((e: unknown) => setError(errorMessage(e))).
    finally(() => setBusy(false));
  };
  const limits = [
  p.totalLimit !== null ? `${p.usedCount} of ${p.totalLimit} used` : `Used ${p.usedCount} ${p.usedCount === 1 ? 'time' : 'times'}`,
  p.perCustomerLimit !== null ? `${p.perCustomerLimit === 1 ? 'once' : `${p.perCustomerLimit} times`} per customer` : null].
  filter(Boolean).join(' · ');

  return (
    <li className="rounded-2xl border border-line bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{p.name}</span>
            <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${st.cls}`}>{st.text}</span>
          </p>
          <p className="mt-1 text-sm text-neutral-800">{p.label}</p>
          <p className="mt-1 text-xs text-neutral-500">
            {p.code ? <>Code <span className="rounded bg-canvas px-1.5 py-0.5 font-mono font-medium text-ink">{p.code}</span></> : 'Automatic — no code needed'}
            {' · '}{date(p.startsAt)} – {p.endsAt ? date(p.endsAt) : 'until paused'}
            {' · '}{limits}
          </p>
        </div>
        {owner && p.status !== 'ENDED' &&
        <button type="button" disabled={busy} onClick={toggle} className="h-8 rounded-lg border border-line px-3 text-xs font-medium hover:bg-canvas disabled:opacity-50">
            {p.active ? 'Pause' : 'Resume'}
          </button>
        }
      </div>
      <dl className="mt-3 grid grid-cols-3 gap-2 border-t border-line pt-3 text-sm">
        <div><dt className="text-xs text-neutral-500">Paid orders</dt><dd className="tabular-nums font-medium">{p.results.orders}</dd></div>
        <div><dt className="text-xs text-neutral-500">Sales with it</dt><dd className="tabular-nums font-medium">{formatNaira(naira(p.results.salesKobo))}</dd></div>
        <div><dt className="text-xs text-neutral-500">Discount given</dt><dd className="tabular-nums font-medium">{formatNaira(naira(p.results.discountKobo))}</dd></div>
      </dl>
      {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
    </li>);

}

const inputCls = 'mt-1 h-9 w-full rounded-lg border border-line bg-white px-3 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20';
const koboOf = (nairaText: string) => nairaText.trim() ? Math.round(Number(nairaText) * 100) : undefined;
const intOf = (text: string) => text.trim() ? Number(text) : undefined;

function Field({ id, label, hint, children }: {id: string;label: string;hint?: string;children: ReactNode;}) {
  return (
    <div>
      <label htmlFor={id} className="text-xs font-medium">{label}</label>
      {children}
      {hint && <p className="mt-1 text-xs text-neutral-500">{hint}</p>}
    </div>);

}

function CreateForm({ onCancel, onCreated }: {onCancel: () => void;onCreated: () => void;}) {
  const [name, setName] = useState('');
  const [type, setType] = useState<Type>('PERCENT');
  const [automatic, setAutomatic] = useState(false);
  const [code, setCode] = useState('');
  const [percent, setPercent] = useState('');
  const [cap, setCap] = useState('');
  const [amount, setAmount] = useState('');
  const [minSpend, setMinSpend] = useState('');
  const [starts, setStarts] = useState('');
  const [ends, setEnds] = useState('');
  const [totalLimit, setTotalLimit] = useState('');
  const [perCustomer, setPerCustomer] = useState('1');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = () => {
    setBusy(true);
    setError('');
    api('/merchant/promotions', {
      body: {
        name: name.trim(),
        type,
        code: automatic ? undefined : code.trim(),
        percentOff: type === 'PERCENT' ? intOf(percent) : undefined,
        maxDiscountKobo: type === 'PERCENT' ? koboOf(cap) : undefined,
        amountOffKobo: type === 'FIXED' ? koboOf(amount) : undefined,
        minSpendKobo: koboOf(minSpend),
        // Whole Lagos days: from the start of the first to the end of the last.
        startsAt: starts ? `${starts}T00:00:00+01:00` : undefined,
        endsAt: ends ? `${ends}T23:59:59+01:00` : undefined,
        totalLimit: intOf(totalLimit),
        perCustomerLimit: automatic ? undefined : intOf(perCustomer)
      }
    }).
    then(onCreated).
    catch((e: unknown) => setError(errorMessage(e))).
    finally(() => setBusy(false));
  };

  const TYPES: {id: Type;label: string;}[] = [
  { id: 'PERCENT', label: '% off' },
  { id: 'FIXED', label: '₦ off' },
  { id: 'FREE_DELIVERY', label: 'Free delivery' }];


  return (
    <form onSubmit={(e) => {e.preventDefault();submit();}} className="mt-6 rounded-2xl border border-line bg-white p-4" aria-label="New promotion">
      <h2 className="font-medium">New promotion</h2>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <Field id="pr-name" label="Name (customers see it at checkout)">
          <input id="pr-name" required minLength={2} maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. December sale" className={inputCls} />
        </Field>
        <fieldset>
          <legend className="text-xs font-medium">Discount</legend>
          <div className="mt-1 flex gap-1">
            {TYPES.map((t) =>
            <button key={t.id} type="button" aria-pressed={type === t.id} onClick={() => setType(t.id)} className={`h-9 flex-1 rounded-lg px-2 text-sm font-medium ring-1 ${type === t.id ? 'bg-ink text-white ring-ink' : 'bg-white text-neutral-700 ring-line hover:bg-canvas'}`}>{t.label}</button>
            )}
          </div>
        </fieldset>

        {type === 'PERCENT' && <>
            <Field id="pr-pct" label="Percentage off (1–90)">
              <input id="pr-pct" required type="number" min={1} max={90} value={percent} onChange={(e) => setPercent(e.target.value)} className={inputCls} />
            </Field>
            <Field id="pr-cap" label="Most it can take off (₦, optional)">
              <input id="pr-cap" type="number" min={50} value={cap} onChange={(e) => setCap(e.target.value)} className={inputCls} />
            </Field>
          </>}
        {type === 'FIXED' &&
        <Field id="pr-amt" label="Amount off (₦)" hint="Never more than the items in your store’s part of the order.">
            <input id="pr-amt" required type="number" min={50} value={amount} onChange={(e) => setAmount(e.target.value)} className={inputCls} />
          </Field>
        }
        <Field id="pr-min" label="Minimum spend at your store (₦, optional)" hint={type === 'FREE_DELIVERY' ? 'Your delivery fee is waived; pickup orders don’t qualify.' : undefined}>
          <input id="pr-min" type="number" min={0} value={minSpend} onChange={(e) => setMinSpend(e.target.value)} className={inputCls} />
        </Field>

        <fieldset className="sm:col-span-2">
          <legend className="text-xs font-medium">How customers get it</legend>
          <div className="mt-1 flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-2"><input type="radio" name="pr-mode" checked={!automatic} onChange={() => setAutomatic(false)} /> They type a code</label>
            <label className="flex items-center gap-2"><input type="radio" name="pr-mode" checked={automatic} onChange={() => setAutomatic(true)} /> Automatic for everyone (shown on your product pages)</label>
          </div>
        </fieldset>
        {!automatic && <>
            <Field id="pr-code" label="Code" hint="3–20 letters and numbers. Codes are unique across WakaTrade.">
              <input id="pr-code" required pattern="[A-Za-z0-9]{3,20}" maxLength={20} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="e.g. ADA10" className={`${inputCls} font-mono uppercase`} />
            </Field>
            <Field id="pr-per" label="Uses per customer">
              <input id="pr-per" type="number" min={1} max={1000} value={perCustomer} onChange={(e) => setPerCustomer(e.target.value)} className={inputCls} />
            </Field>
          </>}

        <Field id="pr-start" label="Starts (optional, default now)">
          <input id="pr-start" type="date" value={starts} onChange={(e) => setStarts(e.target.value)} className={inputCls} />
        </Field>
        <Field id="pr-end" label="Ends (optional, last day included)">
          <input id="pr-end" type="date" value={ends} min={starts || undefined} onChange={(e) => setEnds(e.target.value)} className={inputCls} />
        </Field>
        <Field id="pr-limit" label="Total uses (optional)" hint="Stops once this many orders have used it.">
          <input id="pr-limit" type="number" min={1} value={totalLimit} onChange={(e) => setTotalLimit(e.target.value)} className={inputCls} />
        </Field>
      </div>
      <p className="mt-4 text-xs text-neutral-500">The discount can’t be changed after creating it; you can rename, pause, resume, change the end date or the total uses.</p>
      {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
      <div className="mt-4 flex gap-2">
        <button type="submit" disabled={busy} className="h-9 rounded-lg bg-brand-dark px-4 text-sm font-medium text-white hover:bg-brand disabled:opacity-50">{busy ? 'Creating…' : 'Create promotion'}</button>
        <button type="button" onClick={onCancel} className="h-9 rounded-lg px-3 text-sm font-medium hover:bg-canvas">Cancel</button>
      </div>
    </form>);

}
