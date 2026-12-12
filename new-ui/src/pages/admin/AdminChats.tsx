import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { CheckCircle2Icon, InboxIcon, MessageCircleIcon } from 'lucide-react';
import { AdminShell } from '../../components/admin/AdminShell';
import { Pill } from '../../components/merchant/OrderBadges';
import { useApi } from '../../hooks/useApi';
import { api, errorMessage } from '../../lib/api';
import { formatPhone } from '../../lib/format';

type Status = 'OPEN' | 'RESOLVED';
type Row = {id: string;phone: string;customerName: string | null;reason: string;summary: string;status: Status;createdAt: string;resolvedAt: string | null;};
type Detail = Omit<Row, 'customerName'> & {
  customer: {id: string;name: string;} | null;
  resolvedBy: string | null;
  resolutionNote: string | null;
  recentOrders: {ref: string;paymentStatus: string;createdAt: string;}[];
  messages: {at: string;direction: 'INBOUND' | 'OUTBOUND';text: string;}[];
};

/** Why the assistant handed over, in words (codes from the WhatsApp assistant). */
const REASON: Record<string, string> = {
  customer_asked: 'Asked for a person',
  complaint: 'Complaint',
  return_or_refund: 'Return or refund',
  delivery_problem: 'Delivery problem',
  payment_problem: 'Payment problem',
  cannot_help: 'Assistant couldn’t help',
  other: 'Other'
};
const reasonText = (r: string) => REASON[r] ?? r.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

const waited = (iso: string) => {
  const m = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
  return m < 60 ? `${Math.max(1, m)} min` : m < 48 * 60 ? `${Math.floor(m / 60)} h` : `${Math.floor(m / 1440)} d`;
};
const at = (iso: string) => new Date(iso).toLocaleString('en-NG', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Africa/Lagos' });

/** Admin → WhatsApp chats: customers the assistant handed to a person, longest waiting first. */
export function AdminChats() {
  const [status, setStatus] = useState<Status>('OPEN');
  const res = useApi<Row[]>(`/admin/support/handovers?status=${status}`);
  // New handovers arrive at any time.
  useEffect(() => {
    const t = setInterval(() => void res.reload(), 30_000);
    return () => clearInterval(t);
  }, [res.reload]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = res.data;

  return (
    <AdminShell crumbs={[{ label: 'WhatsApp chats', icon: MessageCircleIcon }]}>
      <h1 className="text-2xl font-semibold tracking-tight">WhatsApp chats</h1>
      <p className="mt-1 max-w-2xl text-sm text-neutral-600">Customers the WhatsApp assistant handed to a person. While a chat is open the assistant stays quiet; your replies go to the customer on WhatsApp. Resolving hands the chat back to the assistant.</p>

      <div role="tablist" aria-label="Show" className="mt-6 flex gap-1">
        {(['OPEN', 'RESOLVED'] as Status[]).map((s) =>
        <button key={s} role="tab" aria-selected={status === s} onClick={() => setStatus(s)} className={`h-8 rounded-full px-3 text-sm font-medium ring-1 ${status === s ? 'bg-ink text-white ring-ink' : 'bg-white text-neutral-700 ring-line hover:bg-canvas'}`}>
            {s === 'OPEN' ? `Waiting${status === 'OPEN' && rows ? ` · ${rows.length}` : ''}` : 'Resolved'}
          </button>
        )}
      </div>

      <div className="mt-4">
        {res.error ?
        <p role="alert" className="rounded-2xl border border-red-200 bg-red-50 px-6 py-6 text-sm text-red-800">{res.error.message}</p> :
        !rows ?
        <p className="rounded-2xl border border-line bg-white px-6 py-16 text-center text-sm text-neutral-600" aria-busy="true">Loading…</p> :
        rows.length === 0 ?
        <div className="flex flex-col items-center rounded-2xl border border-dashed border-neutral-300 bg-white px-6 py-16 text-center">
            <InboxIcon className="h-10 w-10 text-muted" aria-hidden="true" />
            <p className="mt-3 text-sm text-neutral-600">{status === 'OPEN' ? 'No customer is waiting for a person.' : 'No resolved chats yet.'}</p>
          </div> :

        <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-white">
            {rows.map((h) =>
          <li key={h.id}>
                <Link to={`/admin/chats/${h.id}`} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 hover:bg-canvas/60">
                  <span className="min-w-0">
                    <span className="block text-sm font-medium">{h.customerName ?? 'Unknown customer'} <span className="font-normal text-neutral-500">· {formatPhone(h.phone)}</span></span>
                    <span className="mt-0.5 block truncate text-xs text-neutral-500">{h.summary}</span>
                  </span>
                  <span className="flex items-center gap-3 text-xs text-neutral-500">
                    {h.status === 'OPEN' && <span className="tabular-nums">waiting {waited(h.createdAt)}</span>}
                    <Pill label={reasonText(h.reason)} tone={h.status === 'OPEN' ? 'amber' : 'neutral'} />
                  </span>
                </Link>
              </li>
          )}
          </ul>
        }
      </div>
    </AdminShell>);

}

/** Admin → WhatsApp chats → one customer. */
export function AdminChat() {
  const { id = '' } = useParams();
  const res = useApi<Detail>(`/admin/support/handovers/${encodeURIComponent(id)}`);
  const d = res.data;
  const [text, setText] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const endRef = useRef<HTMLDivElement>(null);
  // While open, the customer may write again: keep the conversation fresh.
  useEffect(() => {
    if (d?.status !== 'OPEN') return;
    const t = setInterval(() => void res.reload(), 15_000);
    return () => clearInterval(t);
  }, [d?.status, res.reload]); // eslint-disable-line react-hooks/exhaustive-deps
  const count = d?.messages.length ?? 0;
  useEffect(() => {
    if (count) endRef.current?.scrollIntoView({ block: 'nearest' });
  }, [count]);

  const run = (path: string, body: object, after: () => void) => {
    setBusy(true);
    setError('');
    api(`/admin/support/handovers/${id}/${path}`, { body }).
    then(() => {after();return res.reload();}).
    catch((e: unknown) => setError(errorMessage(e))).
    finally(() => setBusy(false));
  };

  return (
    <AdminShell crumbs={[{ label: 'WhatsApp chats', icon: MessageCircleIcon, to: '/admin/chats' }, { label: d?.customer?.name ?? 'Chat' }]}>
      <Link to="/admin/chats" className="text-sm text-neutral-600 hover:text-ink">← All chats</Link>
      {res.error ?
      <p role="alert" className="mt-4 rounded-2xl border border-red-200 bg-red-50 px-6 py-6 text-sm text-red-800">{res.error.message}</p> :
      !d ?
      <p className="mt-4 rounded-2xl border border-line bg-white px-6 py-16 text-center text-sm text-neutral-600" aria-busy="true">Loading…</p> :

      <div className="mt-4 grid gap-6 lg:grid-cols-[1fr_300px]">
          <div className="min-w-0">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h1 className="text-xl font-semibold tracking-tight">{d.customer?.name ?? 'Unknown customer'}</h1>
                <p className="mt-0.5 text-sm text-neutral-600">{formatPhone(d.phone)} · handed over {at(d.createdAt)}</p>
              </div>
              <Pill label={d.status === 'OPEN' ? `Waiting ${waited(d.createdAt)}` : 'Resolved'} tone={d.status === 'OPEN' ? 'amber' : 'neutral'} />
            </div>
            <p className="mt-3 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900"><span className="font-medium">{reasonText(d.reason)}:</span> {d.summary}</p>

            <ol aria-label="Conversation" className="mt-4 flex max-h-[60vh] flex-col gap-2 overflow-y-auto rounded-2xl border border-line bg-canvas/60 p-3">
              {d.messages.length === 0 && <li className="py-6 text-center text-sm text-neutral-500">No messages in the last day.</li>}
              {d.messages.map((m, i) =>
            <li key={i} className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm ${m.direction === 'INBOUND' ? 'self-start bg-white' : 'self-end bg-brand-soft/70'}`}>
                  <p className="whitespace-pre-line">{m.text}</p>
                  <p className="mt-1 text-[11px] text-neutral-500">{m.direction === 'INBOUND' ? 'Customer' : 'WakaTrade'} · {at(m.at)}</p>
                </li>
            )}
              <div ref={endRef} />
            </ol>

            {d.status === 'OPEN' ?
          <>
                <form className="mt-4" onSubmit={(e) => {e.preventDefault();run('reply', { text: text.trim() }, () => setText(''));}}>
                  <label htmlFor="chat-reply" className="text-xs font-medium">Reply on WhatsApp</label>
                  <textarea id="chat-reply" rows={3} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-white px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20" />
                  <button type="submit" disabled={busy || !text.trim()} className="mt-2 h-9 rounded-lg bg-brand-dark px-4 text-sm font-medium text-white hover:bg-brand disabled:opacity-50">{busy ? 'Sending…' : 'Send'}</button>
                </form>
                <form className="mt-6 rounded-xl border border-line bg-white p-3" onSubmit={(e) => {e.preventDefault();run('resolve', { note: note.trim() }, () => setNote(''));}}>
                  <label htmlFor="chat-note" className="text-xs font-medium">Resolve: what was done? (kept on record; the customer is told the assistant is back)</label>
                  <input id="chat-note" required minLength={5} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-line px-3 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20" />
                  <button type="submit" disabled={busy || note.trim().length < 5} className="mt-2 h-8 rounded-lg bg-ink px-3 text-xs font-medium text-white disabled:opacity-50">Resolve and hand back</button>
                </form>
              </> :

          <p className="mt-4 flex items-start gap-2 rounded-xl bg-canvas px-4 py-3 text-sm text-neutral-700">
                <CheckCircle2Icon className="mt-0.5 h-4 w-4 shrink-0 text-brand-dark" aria-hidden="true" />
                <span>Resolved{d.resolvedAt ? ` ${at(d.resolvedAt)}` : ''}{d.resolvedBy ? ` by ${d.resolvedBy}` : ''}{d.resolutionNote ? `: ${d.resolutionNote.replace(/[.!]+$/, '')}` : ''}.</span>
              </p>
          }
            {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
          </div>

          <aside className="h-fit rounded-2xl border border-line bg-white p-4">
            <h2 className="text-sm font-medium">Recent orders</h2>
            {d.recentOrders.length === 0 ?
          <p className="mt-2 text-sm text-neutral-600">{d.customer ? 'No orders yet.' : 'Not signed in on WakaTrade, so no orders to show.'}</p> :

          <ul className="mt-2 flex flex-col gap-2 text-sm">
                {d.recentOrders.map((o) =>
            <li key={o.ref}>
                    <span className="block font-mono text-xs font-medium">{o.ref}</span>
                    <span className="block text-xs text-neutral-500">{o.paymentStatus.toLowerCase().replace(/_/g, ' ')} · {at(o.createdAt)}</span>
                  </li>
            )}
              </ul>
          }
          </aside>
        </div>
      }
    </AdminShell>);

}
