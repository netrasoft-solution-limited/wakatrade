import { useState } from 'react';
import { CheckCircle2Icon, RotateCcwIcon } from 'lucide-react';
import { AdminShell } from '../../components/admin/AdminShell';
import { Pill } from '../../components/merchant/OrderBadges';
import type { Tone } from '../../components/merchant/OrderBadges';
import { useApi } from '../../hooks/useApi';
import { api, errorMessage, naira } from '../../lib/api';
import { formatNaira } from '../../lib/format';

type Status = 'PENDING' | 'PROCESSING' | 'SUCCEEDED' | 'FAILED' | 'NEEDS_REVIEW';
type Refund = {
  id: string;
  orderRef: string;
  subOrderRef: string | null;
  customerName: string;
  amountKobo: number;
  reason: string;
  status: Status;
  attempts: number;
  lastError: string | null;
  notBefore: string;
  provider: string;
  paymentReference: string;
  providerRef: string | null;
  createdAt: string;
};
type View = 'attention' | 'progress' | 'done';

const STATUS: Record<Status, {label: string;tone: Tone;}> = {
  NEEDS_REVIEW: { label: 'Check with Paystack', tone: 'red' },
  FAILED: { label: 'Failed', tone: 'red' },
  PENDING: { label: 'Queued', tone: 'amber' },
  PROCESSING: { label: 'Sent, waiting', tone: 'blue' },
  SUCCEEDED: { label: 'Refunded', tone: 'green' }
};
const REASON: Record<string, string> = {
  merchant_rejected: 'Store couldn’t fulfil',
  merchant_timeout: 'Store didn’t confirm in time',
  late_payment_no_stock: 'Paid after items sold out',
  duplicate_payment: 'Charged twice'
};
/** What Paystack said, in words. */
const OUTCOME: Record<string, string> = {
  processing: 'Paystack accepted it and is processing it',
  succeeded: 'refunded',
  retry_later: 'Paystack is busy; we’ll retry automatically',
  failed: 'Paystack refused it; see the reason above',
  needs_review: 'still unclear; check the Paystack dashboard',
  skipped: 'already being handled',
  pending: 'still processing at Paystack'
};
const outcome = (o?: string) => o ? OUTCOME[o] ?? o.replace(/_/g, ' ') : 'checking';
const at = (iso: string) => new Date(iso).toLocaleString('en-NG', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Africa/Lagos' });

/**
 * Admin → Refunds: refunds a person has to look at. Refunds are sent to Paystack
 * automatically; this is for the ones Paystack refused, or where it never said
 * whether it created the refund. Every action needs a note and is audited.
 */
export function AdminRefunds() {
  const [view, setView] = useState<View>('attention');
  // Shown above the list: the refund's card may leave this tab once it's handled.
  const [flash, setFlash] = useState('');
  // One list per state (each the 100 oldest), so a busy day of routine refunds
  // can never push the ones that need a person out of view.
  const review = useApi<Refund[]>('/admin/refunds?status=NEEDS_REVIEW');
  const failed = useApi<Refund[]>('/admin/refunds?status=FAILED');
  const pending = useApi<Refund[]>(view === 'progress' ? '/admin/refunds?status=PENDING' : null);
  const processing = useApi<Refund[]>(view === 'progress' ? '/admin/refunds?status=PROCESSING' : null);
  const done = useApi<Refund[]>(view === 'done' ? '/admin/refunds?status=SUCCEEDED' : null);
  const both = (a?: Refund[], b?: Refund[]) => a && b ? [...a, ...b].sort((x, y) => x.createdAt.localeCompare(y.createdAt)) : undefined;
  const rows = view === 'attention' ? both(review.data, failed.data) : view === 'progress' ? both(pending.data, processing.data) : done.data;
  const error = (view === 'attention' ? review.error ?? failed.error : view === 'progress' ? pending.error ?? processing.error : done.error);
  const attention = (review.data?.length ?? 0) + (failed.data?.length ?? 0);
  const reload = () => {
    void review.reload();void failed.reload();
    if (view === 'progress') {void pending.reload();void processing.reload();}
    if (view === 'done') void done.reload();
  };

  const TABS: {id: View;label: string;}[] = [
  { id: 'attention', label: `Needs you${review.data && failed.data ? ` · ${attention}` : ''}` },
  { id: 'progress', label: 'In progress' },
  { id: 'done', label: 'Refunded' }];


  return (
    <AdminShell crumbs={[{ label: 'Refunds', icon: RotateCcwIcon }]}>
      <h1 className="text-2xl font-semibold tracking-tight">Refunds</h1>
      <p className="mt-1 max-w-2xl text-sm text-neutral-600">Refunds go to Paystack automatically and are retried if the bank is slow. You’re only needed when Paystack refused one, or never confirmed whether it created it. Check the Paystack dashboard first, then act. Every action is recorded with your note.</p>

      <div role="tablist" aria-label="Show" className="mt-6 flex flex-wrap gap-1">
        {TABS.map((t) =>
        <button key={t.id} role="tab" aria-selected={view === t.id} onClick={() => setView(t.id)} className={`h-8 rounded-full px-3 text-sm font-medium ring-1 ${view === t.id ? 'bg-ink text-white ring-ink' : 'bg-white text-neutral-700 ring-line hover:bg-canvas'}`}>
            {t.label}
          </button>
        )}
      </div>

      {flash &&
      <p role="status" className="mt-4 flex items-start gap-2 rounded-xl border border-brand/30 bg-brand-soft px-4 py-3 text-sm text-brand-dark">
          <CheckCircle2Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{flash}
        </p>
      }

      <div className="mt-4">
        {error ?
        <p role="alert" className="rounded-2xl border border-red-200 bg-red-50 px-6 py-6 text-sm text-red-800">{error.message}</p> :
        !rows ?
        <p className="rounded-2xl border border-line bg-white px-6 py-16 text-center text-sm text-neutral-600" aria-busy="true">Loading…</p> :
        rows.length === 0 ?
        <div className="flex flex-col items-center rounded-2xl border border-dashed border-neutral-300 bg-white px-6 py-16 text-center">
            <CheckCircle2Icon className="h-10 w-10 text-muted" aria-hidden="true" />
            <p className="mt-3 text-sm text-neutral-600">{view === 'attention' ? 'Nothing needs you. Every refund is going through on its own.' : view === 'progress' ? 'No refunds on their way right now.' : 'No completed refunds yet.'}</p>
          </div> :

        <ul className="flex flex-col gap-3">
            {rows.map((r) => <RefundCard key={r.id} r={r} onDone={(m) => {setFlash(m);reload();}} />)}
          </ul>
        }
      </div>
    </AdminShell>);

}

type Mode = null | 'retry' | 'link' | 'send-now';

function RefundCard({ r, onDone }: {r: Refund;onDone: (message: string) => void;}) {
  const [mode, setMode] = useState<Mode>(null);
  const [note, setNote] = useState('');
  const [providerRef, setProviderRef] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const st = STATUS[r.status];
  const waitingGrace = r.status === 'PENDING' && new Date(r.notBefore).getTime() > Date.now();

  const submit = () => {
    setBusy(true);
    setError('');
    api<{outcome?: string;sent?: string;}>(`/admin/refunds/${r.id}/${mode}`, { body: mode === 'link' ? { note: note.trim(), providerRef: providerRef.trim() } : { note: note.trim() } }).
    then((res) => {
      const what = `${formatNaira(naira(r.amountKobo))} refund for ${r.customerName} (${r.subOrderRef ?? r.orderRef})`;
      onDone(mode === 'link' ? `Linked the ${what}. Paystack: ${outcome(res.outcome)}.` : `Sent the ${what}. Paystack: ${outcome(res.sent)}.`);
      setMode(null);
      setNote('');
    }).
    catch((e: unknown) => setError(errorMessage(e))).
    finally(() => setBusy(false));
  };

  return (
    <li id={`refund-${r.id}`} className="rounded-2xl border border-line bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2">
            <span className="text-lg font-semibold tabular-nums">{formatNaira(naira(r.amountKobo))}</span>
            <Pill label={st.label} tone={st.tone} />
          </p>
          <p className="mt-1 text-sm text-neutral-700">
            {r.customerName} · <span className="font-mono text-xs">{r.subOrderRef ?? r.orderRef}</span> · {REASON[r.reason] ?? r.reason.replace(/_/g, ' ')}
          </p>
          <p className="mt-1 text-xs text-neutral-500">
            Recorded {at(r.createdAt)} · Paystack payment <span className="font-mono">{r.paymentReference}</span>
            {r.providerRef ? <> · refund <span className="font-mono">{r.providerRef}</span></> : null}
            {r.attempts ? ` · ${r.attempts} ${r.attempts === 1 ? 'try' : 'tries'}` : ''}
          </p>
        </div>
      </div>

      {r.status === 'NEEDS_REVIEW' &&
      <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-900">
          Paystack didn’t answer clearly{r.lastError ? ` (${r.lastError})` : ''}, so we don’t know whether this refund exists. Search the Paystack dashboard for payment <span className="font-mono">{r.paymentReference}</span>. If there’s no refund, send it again; if there is one, link it so we don’t refund twice.
        </p>
      }
      {r.status === 'FAILED' &&
      <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-900">Paystack refused this refund{r.lastError ? `: ${r.lastError}` : ''}. Fix the cause if you can (for example the payment isn’t settled yet), then try again.</p>
      }
      {r.status === 'PROCESSING' && <p className="mt-3 text-sm text-neutral-600">Sent to Paystack; we check its status automatically.</p>}
      {waitingGrace && <p className="mt-3 text-sm text-neutral-600">Waiting until {at(r.notBefore)} in case the payment is used after all. You can send it now.</p>}

      {mode === null &&
      <div className="mt-3 flex flex-wrap gap-2">
          {r.status === 'NEEDS_REVIEW' && <>
              <button type="button" onClick={() => setMode('retry')} className="h-8 rounded-lg bg-brand-dark px-3 text-xs font-medium text-white hover:bg-brand">Not in Paystack: send again</button>
              <button type="button" onClick={() => setMode('link')} className="h-8 rounded-lg border border-line px-3 text-xs font-medium hover:bg-canvas">Found in Paystack: link it</button>
            </>}
          {r.status === 'FAILED' && <button type="button" onClick={() => setMode('retry')} className="h-8 rounded-lg bg-brand-dark px-3 text-xs font-medium text-white hover:bg-brand">Try again</button>}
          {waitingGrace && <button type="button" onClick={() => setMode('send-now')} className="h-8 rounded-lg border border-line px-3 text-xs font-medium hover:bg-canvas">Send now</button>}
        </div>
      }

      {mode !== null &&
      <form className="mt-3 rounded-xl border border-line p-3" onSubmit={(e) => {e.preventDefault();submit();}}>
          {mode === 'link' &&
        <>
              <label htmlFor={`ref-${r.id}`} className="text-xs font-medium">Paystack refund id (from the dashboard)</label>
              <input id={`ref-${r.id}`} required pattern="[A-Za-z0-9_\-]{1,60}" value={providerRef} onChange={(e) => setProviderRef(e.target.value)} className="mt-1 mb-3 h-9 w-full rounded-lg border border-line px-3 font-mono text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20" />
            </>
        }
          <label htmlFor={`note-${r.id}`} className="text-xs font-medium">
            {mode === 'retry' ? 'What did you check? e.g. “Not in Paystack dashboard; safe to resend”' : mode === 'link' ? 'Note, e.g. “Found in Paystack, created 12 Dec”' : 'Why send it now?'}
          </label>
          <input id={`note-${r.id}`} required minLength={5} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-line px-3 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20" />
          <div className="mt-2 flex gap-2">
            <button type="submit" disabled={busy || note.trim().length < 5} className="h-8 rounded-lg bg-ink px-3 text-xs font-medium text-white disabled:opacity-50">
              {busy ? 'Working…' : mode === 'retry' ? `Send ${formatNaira(naira(r.amountKobo))} refund` : mode === 'link' ? 'Link refund' : 'Send now'}
            </button>
            <button type="button" onClick={() => {setMode(null);setError('');}} className="h-8 rounded-lg px-3 text-xs font-medium hover:bg-canvas">Cancel</button>
          </div>
        </form>
      }
      {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
    </li>);

}
