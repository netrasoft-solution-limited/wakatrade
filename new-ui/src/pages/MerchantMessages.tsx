import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeftIcon, LockIcon, MessageCircleIcon, MessageSquareIcon, SendIcon } from 'lucide-react';
import { PortalHeader } from '../components/portal/PortalHeader';
import { PortalSidebar } from '../components/portal/PortalSidebar';
import { useApi } from '../hooks/useApi';
import { formatDateTime, timeAgo, useNow } from '../hooks/useNow';
import { api, errorMessage } from '../lib/api';

type Inbox = {
  unread: number;
  conversations: {
    id: string;
    orderRef: string;
    customer: string;
    lastMessage: {body: string;sender: 'CUSTOMER' | 'STORE';at: string;} | null;
    unread: number;
    lastMessageAt: string;
  }[];
};

type Thread = {
  id: string | null;
  orderRef: string;
  customer: string;
  fulfilmentStatus: string;
  messages: {id: string;sender: 'CUSTOMER' | 'STORE';senderName: string;body: string;channel: 'WEB' | 'WHATSAPP';at: string;}[];
};

const REFRESH_MS = 20_000;

/** Seller Centre → Messages: conversations with customers about their orders. */
export function MerchantMessages() {
  const [params, setParams] = useSearchParams();
  const selected = params.get('order');
  const inbox = useApi<Inbox>('/merchant/messages');
  const now = useNow(60_000);

  // New messages can arrive any time.
  useEffect(() => {
    const t = setInterval(() => void inbox.reload(), REFRESH_MS);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const list = inbox.data?.conversations ?? [];

  return (
    <div className="flex min-h-screen w-full bg-canvas font-sans text-ink">
      <PortalSidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <PortalHeader crumbs={[{ label: 'Messages', icon: MessageSquareIcon }]} />
        <main className="mx-auto w-full max-w-6xl flex-1 p-4 sm:p-6">
          <h1 className="text-2xl font-semibold tracking-tight">Messages</h1>
          <p className="mt-1 flex items-center gap-1.5 text-sm text-neutral-600">
            <LockIcon className="h-3.5 w-3.5" aria-hidden="true" />
            Customers write from the website or WhatsApp; your replies reach them from WakaTrade’s WhatsApp number. Nobody sees anyone’s phone number.
          </p>

          <div className="mt-6 grid min-h-[520px] overflow-hidden rounded-2xl border border-line bg-white md:grid-cols-[320px_1fr]">
            <nav aria-label="Conversations" className={`border-line md:border-r ${selected ? 'hidden md:block' : ''}`}>
              {inbox.error ?
              <p className="p-5 text-sm text-red-800">{inbox.error.message}</p> :
              !inbox.data ?
              <p className="p-5 text-sm text-neutral-600" aria-busy="true">Loading…</p> :
              list.length === 0 ?
              <div className="flex flex-col items-center px-6 py-16 text-center">
                  <MessageCircleIcon className="h-9 w-9 text-muted" aria-hidden="true" />
                  <p className="mt-3 text-sm text-neutral-600">No messages yet. Customers can write to you from their order, and you can message them from any order page.</p>
                </div> :

              <ul className="divide-y divide-line">
                  {list.map((c) =>
                <li key={c.id}>
                      <button
                    type="button"
                    onClick={() => setParams({ order: c.orderRef })}
                    aria-current={selected === c.orderRef ? 'true' : undefined}
                    className={`flex w-full gap-3 px-4 py-3 text-left hover:bg-canvas ${selected === c.orderRef ? 'bg-brand-soft/50' : ''}`}>

                        <span className="min-w-0 flex-1">
                          <span className="flex items-baseline justify-between gap-2">
                            <span className={`truncate text-sm ${c.unread ? 'font-semibold' : 'font-medium'}`}>{c.customer}</span>
                            <span className="shrink-0 text-xs text-neutral-500">{timeAgo(c.lastMessageAt, now)}</span>
                          </span>
                          <span className="block text-xs text-neutral-500">{c.orderRef}</span>
                          {c.lastMessage &&
                      <span className={`mt-0.5 block truncate text-sm ${c.unread ? 'text-ink' : 'text-neutral-600'}`}>
                              {c.lastMessage.sender === 'STORE' ? 'You: ' : ''}{c.lastMessage.body}
                            </span>
                      }
                        </span>
                        {c.unread > 0 &&
                    <span className="mt-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-brand px-1 text-[10px] font-semibold text-white">{c.unread}</span>
                    }
                      </button>
                    </li>
                )}
                </ul>
              }
            </nav>

            <section className={`flex min-h-[520px] flex-col ${selected ? '' : 'hidden md:flex'}`}>
              {selected ?
              <Conversation key={selected} orderRef={selected} onBack={() => setParams({})} onChanged={() => void inbox.reload()} /> :
              <div className="flex flex-1 items-center justify-center p-6 text-sm text-neutral-500">Choose a conversation.</div>
              }
            </section>
          </div>
        </main>
      </div>
    </div>);

}

function Conversation({ orderRef, onBack, onChanged }: {orderRef: string;onBack: () => void;onChanged: () => void;}) {
  const res = useApi<Thread>(`/merchant/messages/orders/${encodeURIComponent(orderRef)}`);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const t = res.data;

  // Opening marks it read on the server; refresh the list's unread counts.
  useEffect(() => {if (t) onChanged();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t?.id]);
  // Braces matter: newer browsers return a Promise from scrollIntoView, which React would treat as a cleanup.
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [t?.messages.length]);
  useEffect(() => {
    const i = setInterval(() => void res.reload(), REFRESH_MS);
    return () => clearInterval(i);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const send = () => {
    if (!text.trim()) return;
    setBusy(true);
    setError('');
    api<Thread>(`/merchant/messages/orders/${encodeURIComponent(orderRef)}`, { body: { text } }).
    then((r) => {res.set(r);setText('');onChanged();}).
    catch((e: unknown) => setError(errorMessage(e))).
    finally(() => setBusy(false));
  };

  if (res.error) return <p className="p-6 text-sm text-red-800">{res.error.message}</p>;
  if (!t) return <p className="p-6 text-sm text-neutral-600" aria-busy="true">Loading…</p>;

  return (
    <>
      <div className="flex items-center gap-3 border-b border-line px-5 py-3">
        <button type="button" onClick={onBack} aria-label="Back to conversations" className="rounded-lg p-1 hover:bg-canvas md:hidden">
          <ArrowLeftIcon className="h-4 w-4" aria-hidden="true" />
        </button>
        <div className="min-w-0 flex-1">
          <p className="font-medium">{t.customer}</p>
          <Link to={`/merchant/orders/${t.orderRef}`} className="text-xs text-brand-dark hover:underline">Order {t.orderRef}</Link>
        </div>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto bg-canvas/50 px-5 py-4" aria-live="polite">
        {t.messages.length === 0 &&
        <p className="py-10 text-center text-sm text-neutral-500">No messages yet. Write to {t.customer} about this order — it reaches them on WhatsApp.</p>
        }
        {t.messages.map((m) => {
          const mine = m.sender === 'STORE';
          return (
            <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
              <div className={`max-w-[80%] rounded-2xl px-3.5 py-2 text-sm ${mine ? 'rounded-br-sm bg-brand-dark text-white' : 'rounded-bl-sm border border-line bg-white'}`}>
                <p className="whitespace-pre-wrap break-words">{m.body}</p>
                <p className={`mt-1 text-[11px] ${mine ? 'text-white/70' : 'text-neutral-500'}`}>
                  {mine ? m.senderName : `${m.senderName}${m.channel === 'WHATSAPP' ? ' · WhatsApp' : ' · website'}`} · {formatDateTime(m.at)}
                </p>
              </div>
            </div>);

        })}
        <div ref={end} />
      </div>

      <form
        className="border-t border-line p-3"
        onSubmit={(e) => {e.preventDefault();send();}}>

        {error && <p role="alert" className="mb-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
        <div className="flex items-end gap-2">
          <label className="sr-only" htmlFor="reply">Message to {t.customer}</label>
          <textarea
            id="reply"
            rows={2}
            maxLength={1000}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {if (e.key === 'Enter' && !e.shiftKey) {e.preventDefault();send();}}}
            placeholder={`Write to ${t.customer}…`}
            className="min-h-[44px] flex-1 resize-none rounded-xl border border-line bg-white px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20" />

          <button type="submit" disabled={busy || !text.trim()} aria-label="Send" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brand-dark text-white hover:bg-brand disabled:opacity-50">
            <SendIcon className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <p className="mt-1.5 text-xs text-neutral-500">Enter to send · Shift+Enter for a new line</p>
      </form>
    </>);

}
