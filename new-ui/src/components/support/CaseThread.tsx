import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2Icon } from 'lucide-react';
import { Pill } from '../merchant/OrderBadges';
import { CASE_STATUS, type CaseDetail } from '../../data/support';
import { api, errorMessage } from '../../lib/api';

const at = (iso: string) => new Date(iso).toLocaleString('en-NG', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Africa/Lagos' });

/**
 * One support case as a conversation, for the store (`side="store"`) or for
 * WakaTrade staff (`side="staff"`). Replying and resolving call `base` + action.
 */
export function CaseThread({ c, side, base, onChanged }: {c: CaseDetail;side: 'store' | 'staff';base: string;onChanged: (c: CaseDetail) => void;}) {
  const [text, setText] = useState('');
  const [note, setNote] = useState('');
  const [resolving, setResolving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const st = CASE_STATUS[c.status];
  const mine = (fromStaff: boolean) => side === 'staff' ? fromStaff : !fromStaff;

  const run = (path: string, body: object, after?: () => void) => {
    setBusy(true);
    setError('');
    api<CaseDetail>(`${base}/${path}`, { body }).
    then((u) => {onChanged(u);after?.();}).
    catch((e: unknown) => setError(errorMessage(e))).
    finally(() => setBusy(false));
  };

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight">{c.subject}</h1>
          <p className="mt-1 text-sm text-neutral-600">
            {c.ref} · {c.topicLabel} · opened by {c.openedBy}{c.store ? <> at <span className="font-medium text-ink">{c.store.name}</span></> : c.customer ? <> (customer{c.customer.email ? `, ${c.customer.email}` : ''})</> : null}
            {c.order && <> · order {side === 'store' ? <Link to={`/merchant/orders/${c.order.ref}`} className="whitespace-nowrap font-mono font-medium hover:underline">{c.order.ref}</Link> : <span className="whitespace-nowrap font-mono font-medium">{c.order.ref}</span>}</>}
          </p>
          {side === 'staff' && c.order &&
          <p className="mt-1 text-xs text-neutral-500">Order status: payment {c.order.paymentStatus.toLowerCase().replace(/_/g, ' ')}, seller {c.order.fulfilmentStatus.toLowerCase().replace(/_/g, ' ')}{c.order.deliveryStatus ? `, delivery ${c.order.deliveryStatus.toLowerCase().replace(/_/g, ' ')}` : ''}</p>
          }
        </div>
        <Pill label={side === 'store' ? st.store : st.staff} tone={st.tone} />
      </div>

      <ol className="mt-5 flex flex-col gap-3" aria-label="Conversation">
        {c.messages.map((m) =>
        <li key={m.id} className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm ${mine(m.fromStaff) ? 'self-end bg-brand-soft/60' : 'self-start border border-line bg-white'}`}>
            <p className="text-xs font-medium text-neutral-600">{m.author} · {at(m.at)}</p>
            <p className="mt-1 whitespace-pre-line text-neutral-900">{m.body}</p>
          </li>
        )}
      </ol>

      {c.status === 'RESOLVED' &&
      <p className="mt-4 flex items-start gap-2 rounded-xl bg-canvas px-4 py-3 text-sm text-neutral-700">
          <CheckCircle2Icon className="mt-0.5 h-4 w-4 shrink-0 text-brand-dark" aria-hidden="true" />
          <span>Resolved{c.resolvedAt ? ` ${at(c.resolvedAt)}` : ''}{c.resolutionNote ? `: ${c.resolutionNote.replace(/[.!]+$/, '')}` : ''}.{side === 'store' ? ' Not sorted? Reply below and it opens again.' : ''}</span>
        </p>
      }

      <form className="mt-4" onSubmit={(e) => {e.preventDefault();run(side === 'store' ? 'messages' : 'reply', { text: text.trim() }, () => setText(''));}}>
        <label htmlFor="case-reply" className="text-xs font-medium">{side === 'store' ? 'Reply to WakaTrade support' : 'Reply to the store (they’re notified in the Seller Centre and by email)'}</label>
        <textarea id="case-reply" rows={4} maxLength={3000} value={text} onChange={(e) => setText(e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-white px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20" />
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="submit" disabled={busy || !text.trim()} className="h-9 rounded-lg bg-brand-dark px-4 text-sm font-medium text-white hover:bg-brand disabled:opacity-50">{busy ? 'Sending…' : 'Send reply'}</button>
          {c.status !== 'RESOLVED' && side === 'store' &&
          <button type="button" disabled={busy} onClick={() => run('resolve', {})} className="h-9 rounded-lg border border-line px-3 text-sm font-medium hover:bg-canvas disabled:opacity-50">Mark as solved</button>
          }
          {c.status !== 'RESOLVED' && side === 'staff' && !resolving &&
          <button type="button" onClick={() => setResolving(true)} className="h-9 rounded-lg border border-line px-3 text-sm font-medium hover:bg-canvas">Resolve…</button>
          }
        </div>
      </form>

      {resolving && c.status !== 'RESOLVED' &&
      <form className="mt-4 rounded-xl border border-line bg-white p-3" onSubmit={(e) => {e.preventDefault();run('resolve', { note: note.trim() }, () => setResolving(false));}}>
          <label htmlFor="case-note" className="text-xs font-medium">What was done? (shown to the store and kept on record)</label>
          <input id="case-note" required minLength={5} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-line px-3 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20" />
          <div className="mt-2 flex gap-2">
            <button type="submit" disabled={busy || note.trim().length < 5} className="h-8 rounded-lg bg-ink px-3 text-xs font-medium text-white disabled:opacity-50">Resolve case</button>
            <button type="button" onClick={() => setResolving(false)} className="h-8 rounded-lg px-3 text-xs font-medium hover:bg-canvas">Cancel</button>
          </div>
        </form>
      }
      {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
    </div>);

}
