import { useState } from 'react';
import { PercentIcon } from 'lucide-react';
import { AdminShell } from '../../components/admin/AdminShell';
import { Pill } from '../../components/merchant/OrderBadges';
import { useApi } from '../../hooks/useApi';
import { api, errorMessage } from '../../lib/api';

type Scope = 'default' | 'category' | 'store';
type Rule = {
  id: string;
  scope: Scope;
  categoryId: string | null;
  category: string | null;
  store: {name: string;slug: string;} | null;
  ratePercent: number;
  effectiveFrom: string;
  effectiveTo: string | null;
  scheduled: boolean;
};
type Overview = {
  defaultPercent: number;
  rules: Rule[];
  categories: {id: string;name: string;}[];
  history: {at: string;by: string;action: string;data: {scope?: string;target?: string;ratePercent?: number;effectiveFrom?: string;note?: string;} | null;}[];
};

const day = (iso: string) => new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' });
const field = 'mt-1 h-9 w-full rounded-lg border border-line bg-white px-3 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20';

/**
 * Admin → Commission: what WakaTrade charges. A store rate beats a category
 * rate, which beats the default. Orders keep the rate they were placed at.
 */
export function AdminCommission() {
  const res = useApi<Overview>('/admin/commission');
  const [data, setData] = useState<Overview>();
  const o = data ?? res.data;
  const [editing, setEditing] = useState<{scope: Scope;categoryId?: string;label: string;} | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const remove = (r: Rule) => {
    const note = window.prompt(`Remove the ${r.ratePercent}% rate for ${r.store?.name ?? r.category}? It falls back to the ${r.scope === 'store' ? 'category or default' : 'default'} rate. Give a reason:`);
    if (!note || note.trim().length < 5) return;
    setBusy(true);
    setError('');
    api<Overview>(`/admin/commission/rules/${r.id}/remove`, { body: { note: note.trim() } }).
    then(setData).
    catch((e: unknown) => setError(errorMessage(e))).
    finally(() => setBusy(false));
  };

  const scheduledDefault = o?.rules.find((r) => r.scope === 'default' && r.scheduled);
  const catRule = (id: string) => o?.rules.filter((r) => r.scope === 'category' && r.categoryId === id) ?? [];
  const storeRules = o?.rules.filter((r) => r.scope === 'store') ?? [];

  return (
    <AdminShell crumbs={[{ label: 'Commission', icon: PercentIcon }]}>
      <h1 className="text-2xl font-semibold tracking-tight">Commission</h1>
      <p className="mt-1 max-w-2xl text-sm text-neutral-600">What WakaTrade takes from each item sold, after the store’s promotion discount and not on delivery fees. A store rate beats a category rate, which beats the default. Changes apply to new orders only; each order keeps the rate it was placed at.</p>
      {error && <p role="alert" className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}

      {res.error ?
      <p role="alert" className="mt-4 rounded-2xl border border-red-200 bg-red-50 px-6 py-6 text-sm text-red-800">{res.error.message}</p> :
      !o ?
      <p className="mt-4 rounded-2xl border border-line bg-white px-6 py-16 text-center text-sm text-neutral-600" aria-busy="true">Loading…</p> :

      <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_360px]">
          <div className="flex min-w-0 flex-col gap-6">
            <section className="rounded-2xl border border-line bg-white p-5" aria-labelledby="def-heading">
              <h2 id="def-heading" className="text-sm font-semibold text-neutral-600">Default rate</h2>
              <p className="mt-1 text-4xl font-semibold tabular-nums">{o.defaultPercent}%</p>
              {scheduledDefault && <p className="mt-1 text-sm text-amber-800">Changes to {scheduledDefault.ratePercent}% on {day(scheduledDefault.effectiveFrom)}.</p>}
              <button type="button" onClick={() => setEditing({ scope: 'default', label: 'the default rate' })} className="mt-3 h-9 rounded-lg border border-line px-3 text-sm font-medium hover:bg-canvas">Change default</button>
            </section>

            <section className="rounded-2xl border border-line bg-white" aria-labelledby="cat-heading">
              <h2 id="cat-heading" className="border-b border-line px-4 py-3 text-sm font-semibold">By category</h2>
              <ul className="divide-y divide-line">
                {o.categories.map((c) => {
                const rules = catRule(c.id);
                const now = rules.find((r) => !r.scheduled);
                const next = rules.find((r) => r.scheduled);
                return (
                  <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-sm">
                      <span>{c.name}</span>
                      <span className="flex items-center gap-2">
                        <span className="tabular-nums">{now ? `${now.ratePercent}%` : <span className="text-neutral-500">default ({o.defaultPercent}%)</span>}</span>
                        {next && <Pill label={`${next.ratePercent}% from ${day(next.effectiveFrom)}`} tone="amber" />}
                        <button type="button" disabled={busy} onClick={() => setEditing({ scope: 'category', categoryId: c.id, label: c.name })} className="h-7 rounded-md px-2 text-xs font-medium text-brand-dark hover:bg-canvas">Set</button>
                        {now && <button type="button" disabled={busy} onClick={() => remove(now)} className="h-7 rounded-md px-2 text-xs font-medium text-neutral-600 hover:bg-canvas">Use default</button>}
                      </span>
                    </li>);

              })}
              </ul>
            </section>

            <section className="rounded-2xl border border-line bg-white" aria-labelledby="store-heading">
              <div className="flex items-center justify-between border-b border-line px-4 py-3">
                <h2 id="store-heading" className="text-sm font-semibold">Store rates</h2>
                <button type="button" onClick={() => setEditing({ scope: 'store', label: 'a store' })} className="h-8 rounded-lg border border-line px-3 text-xs font-medium hover:bg-canvas">Add store rate</button>
              </div>
              {storeRules.length === 0 ?
            <p className="px-4 py-4 text-sm text-neutral-600">No store has its own rate. Use this for special deals, e.g. a lower launch rate.</p> :

            <ul className="divide-y divide-line">
                  {storeRules.map((r) =>
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-sm">
                      <span>{r.store?.name} <span className="text-xs text-neutral-500">/{r.store?.slug}</span></span>
                      <span className="flex items-center gap-2">
                        <span className="tabular-nums">{r.ratePercent}%</span>
                        {r.scheduled && <Pill label={`from ${day(r.effectiveFrom)}`} tone="amber" />}
                        <button type="button" disabled={busy} onClick={() => remove(r)} className="h-7 rounded-md px-2 text-xs font-medium text-neutral-600 hover:bg-canvas">Remove</button>
                      </span>
                    </li>
              )}
                </ul>
            }
            </section>
          </div>

          <div className="flex flex-col gap-6">
            {editing && <RuleForm key={`${editing.scope}-${editing.categoryId ?? ''}`} target={editing} onCancel={() => setEditing(null)} onSaved={(d) => {setData(d);setEditing(null);}} />}
            <section className="h-fit rounded-2xl border border-line bg-white p-4" aria-labelledby="hist-heading">
              <h2 id="hist-heading" className="text-sm font-semibold">Recent changes</h2>
              {o.history.length === 0 ? <p className="mt-2 text-sm text-neutral-600">No changes yet.</p> :
            <ul className="mt-2 flex flex-col gap-2 text-sm">
                  {o.history.map((h, i) =>
              <li key={i}>
                      <span className="block">{h.action === 'commission.removed' ? 'Removed' : 'Set'} {h.data?.target ?? h.data?.scope}{h.data?.ratePercent !== undefined ? ` ${h.data.ratePercent}%` : ''}{h.data?.effectiveFrom && new Date(h.data.effectiveFrom) > new Date(h.at) ? ` from ${day(h.data.effectiveFrom)}` : ''}</span>
                      <span className="block text-xs text-neutral-500">{h.by} · {day(h.at)}{h.data?.note ? ` · “${h.data.note}”` : ''}</span>
                    </li>
              )}
                </ul>
            }
            </section>
          </div>
        </div>
      }
    </AdminShell>);

}

function RuleForm({ target, onCancel, onSaved }: {target: {scope: Scope;categoryId?: string;label: string;};onCancel: () => void;onSaved: (o: Overview) => void;}) {
  const [rate, setRate] = useState('');
  const [store, setStore] = useState('');
  const [when, setWhen] = useState<'now' | 'later'>('now');
  const [date, setDate] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = () => {
    setBusy(true);
    setError('');
    api<Overview>('/admin/commission/rules', {
      body: {
        scope: target.scope,
        categoryId: target.categoryId,
        merchantSlug: target.scope === 'store' ? store.trim().replace(/^\//, '') : undefined,
        ratePercent: Number(rate),
        // Midnight Lagos time on the chosen day.
        effectiveFrom: when === 'later' && date ? `${date}T00:00:00+01:00` : undefined,
        note: note.trim()
      }
    }).
    then(onSaved).
    catch((e: unknown) => setError(errorMessage(e))).
    finally(() => setBusy(false));
  };

  return (
    <form className="h-fit rounded-2xl border border-brand/40 bg-white p-4" onSubmit={(e) => {e.preventDefault();submit();}} aria-label="Set a commission rate">
      <h2 className="text-sm font-semibold">Set rate for {target.label}</h2>
      {target.scope === 'store' &&
      <div className="mt-3">
          <label htmlFor="rule-store" className="text-xs font-medium">Store web address</label>
          <input id="rule-store" required value={store} onChange={(e) => setStore(e.target.value.toLowerCase())} placeholder="e.g. iya-basira-provisions" className={field} />
        </div>
      }
      <div className="mt-3">
        <label htmlFor="rule-rate" className="text-xs font-medium">Rate (%)</label>
        <input id="rule-rate" required type="number" min={0} max={50} step={0.01} value={rate} onChange={(e) => setRate(e.target.value)} className={field} />
      </div>
      <fieldset className="mt-3">
        <legend className="text-xs font-medium">Starts</legend>
        <label className="mt-1 flex items-center gap-2 text-sm"><input type="radio" name="rule-when" checked={when === 'now'} onChange={() => setWhen('now')} /> Now, for new orders</label>
        <label className="mt-1 flex items-center gap-2 text-sm"><input type="radio" name="rule-when" checked={when === 'later'} onChange={() => setWhen('later')} /> On a date</label>
        {when === 'later' && <input aria-label="Start date" type="date" required value={date} min={new Date().toISOString().slice(0, 10)} onChange={(e) => setDate(e.target.value)} className={field} />}
      </fieldset>
      <div className="mt-3">
        <label htmlFor="rule-note" className="text-xs font-medium">Reason (kept on record)</label>
        <input id="rule-note" required minLength={5} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} className={field} />
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
      <div className="mt-3 flex gap-2">
        <button type="submit" disabled={busy} className="h-9 rounded-lg bg-brand-dark px-4 text-sm font-medium text-white hover:bg-brand disabled:opacity-50">{busy ? 'Saving…' : 'Save rate'}</button>
        <button type="button" onClick={onCancel} className="h-9 rounded-lg px-3 text-sm font-medium hover:bg-canvas">Cancel</button>
      </div>
    </form>);

}
