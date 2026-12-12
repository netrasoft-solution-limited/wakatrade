import { useState } from 'react';
import { BanknoteIcon } from 'lucide-react';
import { AdminShell } from '../../components/admin/AdminShell';
import { Pill, type Tone } from '../../components/merchant/OrderBadges';
import { useApi } from '../../hooks/useApi';
import { api, errorMessage } from '../../lib/api';
import { money, when } from './AdminOrders';

type Status = 'SCHEDULED' | 'PROCESSING' | 'PAID' | 'FAILED' | 'CANCELLED';
type Item = {
  id: string;
  ref: string;
  store: {name: string;slug: string;status: string;};
  amountKobo: number;
  status: Status;
  scheduledFor: string;
  createdAt: string;
  account: string;
  approvedAt: string | null;
  sentAt: string | null;
  paidAt: string | null;
  failedAt: string | null;
  note: string | null;
  entries: number;
};
type Data = {
  rules: {payableAfterDays: number;minimumKobo: number;schedule: string;};
  counts: Partial<Record<Status, {count: number;amountKobo: number;}>>;
  payableNow: {store: string;amountKobo: number;ready: boolean;why: string | null;}[];
  lastRun: {at: string;by: string;} | null;
  items: Item[];
};
type Prepared = {created: {ref: string;store: string;amountKobo: number;}[];skipped: {store: string;amountKobo: number;reason: string;}[];};

const STATUS: Record<Status, {label: string;tone: Tone;}> = {
  SCHEDULED: { label: 'Waiting for approval', tone: 'amber' },
  PROCESSING: { label: 'Sending', tone: 'blue' },
  PAID: { label: 'Paid', tone: 'green' },
  FAILED: { label: 'Not sent', tone: 'red' },
  CANCELLED: { label: 'Held back', tone: 'neutral' }
};
const TABS: Status[] = ['SCHEDULED', 'PROCESSING', 'PAID', 'FAILED', 'CANCELLED'];

/**
 * Admin → Payouts: each week WakaTrade prepares one payout per store from what
 * is payable; an admin approves and Paystack sends it to the store's bank.
 */
export function AdminPayouts() {
  const [tab, setTab] = useState<Status>('SCHEDULED');
  const res = useApi<Data>(`/admin/payouts?status=${tab}`);
  const d = res.data;
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [flash, setFlash] = useState('');
  const [prepared, setPrepared] = useState<Prepared | null>(null);

  const waiting = d?.items.filter((i) => i.status === 'SCHEDULED') ?? [];
  const chosen = waiting.filter((i) => selected.has(i.id));
  const total = chosen.reduce((t, i) => t + i.amountKobo, 0);

  const run = <T,>(fn: () => Promise<T>, after: (r: T) => void) => {
    setBusy(true);
    setError('');
    setFlash('');
    fn().then((r) => {after(r);setSelected(new Set());void res.reload();}).
    catch((e: unknown) => setError(errorMessage(e))).
    finally(() => setBusy(false));
  };

  const prepare = () => run(
    () => api<Prepared>('/admin/payouts/prepare', { body: {} }),
    (r) => {setPrepared(r);setTab('SCHEDULED');}
  );
  const approve = () => {
    if (!chosen.length) return;
    if (!window.confirm(`Send ${chosen.length} ${chosen.length === 1 ? 'payout' : 'payouts'} totalling ${money(total)} through Paystack now? Make sure your Paystack balance covers it.`)) return;
    run(
      () => api<{ref: string;status: string;note: string | null;}[]>('/admin/payouts/approve', { body: { ids: chosen.map((i) => i.id) } }),
      (r) => {
        const sent = r.filter((x) => x.status === 'PROCESSING' || x.status === 'PAID').length;
        const failed = r.filter((x) => x.status === 'FAILED');
        setFlash(`${sent} sent to Paystack.${failed.length ? ` ${failed.length} not sent: ${failed.map((f) => `${f.ref} (${f.note})`).join('; ')}` : ''} Paid payouts are confirmed by Paystack, usually within minutes.`);
      }
    );
  };
  const hold = (i: Item) => {
    const note = window.prompt(`Hold back ${i.ref} (${money(i.amountKobo)} to ${i.store.name})? The money stays in the store’s balance for the next run. Reason:`);
    if (!note || note.trim().length < 5) return;
    run(() => api(`/admin/payouts/${i.id}/hold`, { body: { note: note.trim() } }), () => setFlash(`${i.ref} held back.`));
  };

  return (
    <AdminShell crumbs={[{ label: 'Payouts', icon: BanknoteIcon }]} wide>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Payouts</h1>
          {d && <p className="mt-1 max-w-3xl text-sm text-neutral-600">Sales become payable {d.rules.payableAfterDays} days after delivery. {d.rules.schedule} Payouts start from {money(d.rules.minimumKobo)}; smaller balances wait. Nothing is sent until you approve.{d.lastRun ? ` Last prepared ${when(d.lastRun.at)} by ${d.lastRun.by}.` : ''}</p>}
        </div>
        <button type="button" disabled={busy} onClick={prepare} className="h-9 rounded-lg border border-line bg-white px-3 text-sm font-medium hover:bg-canvas disabled:opacity-50">Prepare payouts now</button>
      </div>

      {error && <p role="alert" className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
      {flash && <p role="status" className="mt-4 rounded-lg bg-brand-soft/60 px-3 py-2 text-sm text-brand-dark">{flash}</p>}
      {prepared &&
      <section className="mt-4 rounded-2xl border border-line bg-white p-4 text-sm" aria-label="Preparation result">
          <p className="font-medium">Prepared {prepared.created.length} {prepared.created.length === 1 ? 'payout' : 'payouts'}{prepared.created.length ? ` totalling ${money(prepared.created.reduce((t, c) => t + c.amountKobo, 0))}` : ''}.</p>
          {prepared.skipped.length > 0 &&
        <>
              <p className="mt-2 text-neutral-600">Not included; their money carries over to the next run:</p>
              <ul className="mt-1 flex flex-col gap-1">
                {Object.entries(prepared.skipped.reduce<Record<string, typeof prepared.skipped>>((g, s) => ({ ...g, [s.reason]: [...(g[s.reason] ?? []), s] }), {})).map(([reason, stores]) =>
            <li key={reason}>
                    <details>
                      <summary className="cursor-pointer text-neutral-700">{reason}: {stores.length} {stores.length === 1 ? 'store' : 'stores'}, {money(stores.reduce((t, x) => t + x.amountKobo, 0))}</summary>
                      <ul className="mt-1 max-h-48 overflow-y-auto pl-5 text-xs text-neutral-600">
                        {stores.map((x, i) => <li key={i}>{x.store}: {money(x.amountKobo)}</li>)}
                      </ul>
                    </details>
                  </li>
            )}
              </ul>
            </>
        }
        </section>
      }

      <div className="mt-6 grid gap-6 xl:grid-cols-[1fr_320px]">
        <div className="min-w-0">
          <div role="tablist" aria-label="Show" className="flex flex-wrap gap-1">
            {TABS.map((s) =>
            <button key={s} role="tab" aria-selected={tab === s} onClick={() => {setTab(s);setSelected(new Set());}} className={`h-8 rounded-full px-3 text-sm font-medium ring-1 ${tab === s ? 'bg-ink text-white ring-ink' : 'bg-white text-neutral-700 ring-line hover:bg-canvas'}`}>
                {STATUS[s].label}{d?.counts[s] ? ` · ${d.counts[s]!.count}` : ''}
              </button>
            )}
          </div>

          {tab === 'SCHEDULED' && waiting.length > 0 &&
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-amber-50 px-4 py-3 text-sm">
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={chosen.length === waiting.length} onChange={(e) => setSelected(new Set(e.target.checked ? waiting.map((i) => i.id) : []))} />
                Select all ({waiting.length}, {money(waiting.reduce((t, i) => t + i.amountKobo, 0))})
              </label>
              <button type="button" disabled={busy || !chosen.length} onClick={approve} className="h-9 rounded-lg bg-brand-dark px-4 text-sm font-medium text-white hover:bg-brand disabled:opacity-50">
                {busy ? 'Working…' : chosen.length ? `Approve and send ${money(total)}` : 'Choose payouts to approve'}
              </button>
            </div>
          }

          <div className="mt-3">
            {res.error ?
            <p role="alert" className="rounded-2xl border border-red-200 bg-red-50 px-6 py-6 text-sm text-red-800">{res.error.message}</p> :
            !d ?
            <p className="rounded-2xl border border-line bg-white px-6 py-16 text-center text-sm text-neutral-600" aria-busy="true">Loading…</p> :
            d.items.length === 0 ?
            <p className="rounded-2xl border border-dashed border-neutral-300 bg-white px-6 py-16 text-center text-sm text-neutral-600">{tab === 'SCHEDULED' ? 'No payouts waiting. Payouts are prepared every Monday, or with “Prepare payouts now”.' : 'Nothing here.'}</p> :

            <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-white">
                {d.items.map((i) =>
              <li key={i.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
                    <span className="flex min-w-0 items-start gap-3">
                      {i.status === 'SCHEDULED' &&
                  <input type="checkbox" aria-label={`Select ${i.ref}`} className="mt-1" checked={selected.has(i.id)} onChange={(e) => setSelected((s) => {const n = new Set(s);if (e.target.checked) n.add(i.id);else n.delete(i.id);return n;})} />
                  }
                      <span className="min-w-0">
                        <span className="block text-sm font-medium">{i.store.name} <span className="font-mono text-xs font-normal text-neutral-500">{i.ref}</span></span>
                        <span className="block text-xs text-neutral-500">{i.account} · {i.entries} entries · week of {when(i.scheduledFor)}</span>
                        <span className="block text-xs text-neutral-500">
                          {i.paidAt ? `Paid ${when(i.paidAt)}` : i.sentAt ? `Sent ${when(i.sentAt)}` : i.approvedAt ? `Approved ${when(i.approvedAt)}` : `Prepared ${when(i.createdAt)}`}
                        </span>
                        {i.note && <span className={`mt-1 block text-xs ${i.status === 'FAILED' ? 'text-red-700' : 'text-neutral-600'}`}>{i.note}</span>}
                      </span>
                    </span>
                    <span className="flex items-center gap-3">
                      <Pill label={STATUS[i.status].label} tone={STATUS[i.status].tone} />
                      <span className="w-28 text-right font-semibold tabular-nums">{money(i.amountKobo)}</span>
                      {i.status === 'SCHEDULED' && <button type="button" disabled={busy} onClick={() => hold(i)} className="h-8 rounded-lg px-2 text-xs font-medium text-neutral-600 hover:bg-canvas">Hold back</button>}
                    </span>
                  </li>
              )}
              </ul>
            }
          </div>
        </div>

        <aside className="h-fit rounded-2xl border border-line bg-white p-4" aria-labelledby="payable-heading">
          <h2 id="payable-heading" className="text-sm font-semibold">Payable, not yet in a payout</h2>
          {!d ? null : d.payableNow.length === 0 ?
          <p className="mt-2 text-sm text-neutral-600">Nothing payable right now.</p> :

          <ul className="mt-2 flex flex-col gap-2 text-sm">
              {d.payableNow.slice(0, 15).map((p, i) =>
            <li key={i} className="flex items-start justify-between gap-2">
                  <span className="min-w-0">
                    <span className="block truncate">{p.store}</span>
                    {p.why && <span className="block text-xs text-amber-800">{p.why}</span>}
                  </span>
                  <span className="tabular-nums">{money(p.amountKobo)}</span>
                </li>
            )}
            </ul>
          }
          {d && d.payableNow.length > 15 && <p className="mt-2 text-xs text-neutral-500">…and {d.payableNow.length - 15} more stores (largest balances shown).</p>}
        </aside>
      </div>
    </AdminShell>);

}
