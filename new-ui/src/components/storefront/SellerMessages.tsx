import { useState } from 'react';
import { MessageCircleIcon, SendIcon } from 'lucide-react';
import { useApi } from '../../hooks/useApi';
import { formatDateTime } from '../../hooks/useNow';
import { api, errorMessage } from '../../lib/api';

type Threads = {
  canMessage: boolean;
  stores: {subRef: string;store: string;messages: {id: string;fromYou: boolean;body: string;at: string;}[];}[];
};

/**
 * "Message the seller" on the customer's order page. Messages go through
 * WakaTrade; replies also arrive on WhatsApp. Neither side sees phone numbers.
 */
export function SellerMessages({ orderRef }: {orderRef: string;}) {
  const res = useApi<Threads>(`/orders/${encodeURIComponent(orderRef)}/messages`);
  const t = res.data;
  if (!t || !t.canMessage) return null;

  return (
    <section className="mt-8 rounded border border-neutral-200 p-5">
      <h2 className="flex items-center gap-2 text-xl font-medium">
        <MessageCircleIcon className="h-5 w-5" aria-hidden="true" />
        Message the {t.stores.length > 1 ? 'sellers' : 'seller'}
      </h2>
      <p className="mt-1 text-sm text-neutral-600">
        Ask about delivery, sizes or anything about this order. Replies come here and on WhatsApp. Your phone number isn’t shared.
      </p>
      <div className="mt-4 flex flex-col gap-6">
        {t.stores.map((s) => <StoreThread key={s.subRef} orderRef={orderRef} thread={s} onSent={res.set} />)}
      </div>
    </section>);

}

function StoreThread({ orderRef, thread: s, onSent }: {orderRef: string;thread: Threads['stores'][number];onSent: (t: Threads) => void;}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const send = () => {
    if (!text.trim()) return;
    setBusy(true);
    setError('');
    api<Threads>(`/orders/${encodeURIComponent(orderRef)}/messages`, { body: { subRef: s.subRef, text } }).
    then((r) => {onSent(r);setText('');}).
    catch((e: unknown) => setError(errorMessage(e))).
    finally(() => setBusy(false));
  };

  return (
    <div>
      <p className="text-sm font-medium">{s.store}</p>
      {s.messages.length > 0 &&
      <div className="mt-2 space-y-2 rounded bg-market-paper p-3" aria-live="polite">
          {s.messages.map((m) =>
        <div key={m.id} className={`flex ${m.fromYou ? 'justify-end' : 'justify-start'}`}>
              <div className={`max-w-[85%] rounded-lg px-3 py-2 text-sm ${m.fromYou ? 'bg-market-ink text-white' : 'border border-neutral-200 bg-white'}`}>
                <p className="whitespace-pre-wrap break-words">{m.body}</p>
                <p className={`mt-1 text-[11px] ${m.fromYou ? 'text-white/70' : 'text-neutral-500'}`}>{m.fromYou ? 'You' : s.store} · {formatDateTime(m.at)}</p>
              </div>
            </div>
        )}
        </div>
      }
      <form className="mt-2 flex items-end gap-2" onSubmit={(e) => {e.preventDefault();send();}}>
        <label className="sr-only" htmlFor={`msg-${s.subRef}`}>Message to {s.store}</label>
        <textarea
          id={`msg-${s.subRef}`}
          rows={2}
          maxLength={1000}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={`Write to ${s.store}…`}
          className="min-h-[44px] flex-1 resize-none rounded-sm border border-neutral-300 bg-white px-3 py-2 text-sm focus:border-market-ink focus:outline-none focus:ring-2 focus:ring-market-amber/40" />

        <button type="submit" disabled={busy || !text.trim()} aria-label={`Send to ${s.store}`} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-sm bg-market-ink text-white hover:bg-black disabled:opacity-50">
          <SendIcon className="h-4 w-4" aria-hidden="true" />
        </button>
      </form>
      {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
    </div>);

}
