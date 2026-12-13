import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { CheckCircle2Icon } from 'lucide-react';
import { CustomerSignIn } from '../components/storefront/CustomerSignIn';
import { StoreLayout } from '../components/storefront/StoreLayout';
import type { CaseDetail } from '../data/support';
import { useApi } from '../hooks/useApi';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../state/AuthStore';

const at = (iso: string) => new Date(iso).toLocaleString('en-NG', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Africa/Lagos' });
const STATUS = { OPEN: 'We’re looking into it', ANSWERED: 'WakaTrade replied', RESOLVED: 'Resolved' } as const;

/** A customer's help request with WakaTrade support (/help/:ref). */
export function CustomerHelpCase() {
  const { ref = '' } = useParams();
  const auth = useAuth();
  const signedIn = !!auth.user?.roles.includes('CUSTOMER');
  const res = useApi<CaseDetail>(signedIn ? `/support/cases/${encodeURIComponent(ref)}` : null);
  const [c, setC] = useState<CaseDetail>();
  useEffect(() => {if (res.data) setC(res.data);}, [res.data]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  return (
    <StoreLayout>
      <div className="mx-auto max-w-2xl px-5 py-8">
        {auth.user === undefined ? null : !signedIn ?
        <>
            <h1 className="text-2xl font-medium">Your help request</h1>
            <div className="mt-4"><CustomerSignIn intro="Sign in with the email you used to see this request." /></div>
          </> :
        res.error ?
        <p role="alert" className="rounded border border-red-200 bg-red-50 px-4 py-4 text-sm text-red-800">{res.error.message}</p> :
        !c ?
        <p className="py-16 text-center text-sm text-neutral-600" aria-busy="true">Loading…</p> :

        <>
            {c.order && <Link to={`/orders/${c.order.ref.replace(/-[A-Z]$/, '')}`} className="text-sm text-neutral-600 hover:underline">← Back to order {c.order.ref.replace(/-[A-Z]$/, '')}</Link>}
            <h1 className="mt-3 text-2xl font-medium">{c.subject}</h1>
            <p className="mt-1 text-sm text-neutral-600">{c.ref} · {STATUS[c.status]}</p>

            <ol className="mt-6 flex flex-col gap-3" aria-label="Conversation">
              {c.messages.map((m) =>
            <li key={m.id} className={`max-w-[85%] rounded px-4 py-3 text-sm ${m.fromStaff ? 'self-start bg-market-paper' : 'self-end border border-neutral-200'}`}>
                  <p className="text-xs font-medium text-neutral-600">{m.author} · {at(m.at)}</p>
                  <p className="mt-1 whitespace-pre-line">{m.body}</p>
                </li>
            )}
            </ol>
            {c.status === 'RESOLVED' &&
          <p className="mt-4 flex items-start gap-2 rounded bg-market-paper px-4 py-3 text-sm">
                <CheckCircle2Icon className="mt-0.5 h-4 w-4 shrink-0 text-[#128C4B]" aria-hidden="true" />
                <span>Resolved{c.resolutionNote ? `: ${c.resolutionNote.replace(/[.!]+$/, '')}` : ''}. Not sorted? Reply below and we’ll look again.</span>
              </p>
          }
            <form className="mt-5" onSubmit={(e) => {
            e.preventDefault();
            setBusy(true);
            setError('');
            api<CaseDetail>(`/support/cases/${c.ref}/messages`, { body: { text: text.trim() } }).
            then((u) => {setC(u);setText('');}).
            catch((err: unknown) => setError(errorMessage(err))).
            finally(() => setBusy(false));
          }}>
              <label htmlFor="help-reply" className="text-sm font-medium">Reply to WakaTrade support</label>
              <textarea id="help-reply" rows={3} maxLength={3000} value={text} onChange={(e) => setText(e.target.value)} className="mt-1 w-full rounded-sm border border-neutral-300 px-3 py-2 text-sm" />
              {error && <p role="alert" className="mt-1 text-sm text-red-700">{error}</p>}
              <button type="submit" disabled={busy || !text.trim()} className="mt-2 h-10 rounded-sm bg-market-amber px-5 text-sm font-semibold hover:bg-market-amberDark disabled:opacity-50">{busy ? 'Sending…' : 'Send'}</button>
            </form>
            <p className="mt-4 text-xs text-neutral-500">We reply Monday to Saturday, 8am to 8pm (Lagos time), here and by email.</p>
          </>
        }
      </div>
    </StoreLayout>);

}
