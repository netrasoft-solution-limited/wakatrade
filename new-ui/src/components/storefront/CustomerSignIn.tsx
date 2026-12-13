import { useEffect, useRef, useState } from 'react';
import { FlaskConicalIcon, MailIcon } from 'lucide-react';
import { api, errorMessage } from '../../lib/api';
import { latestEmailCode } from '../../lib/devEmail';
import { DEV_TOOLS } from '../../lib/devTools';
import { useAuth, type User } from '../../state/AuthStore';

const RESEND_AFTER_S = 30;
const btnPrimary = 'inline-flex h-11 items-center justify-center gap-2 rounded-sm bg-market-ink px-5 text-sm font-semibold text-white hover:bg-black disabled:opacity-60';
const input = 'h-11 w-full rounded-sm border border-neutral-300 bg-white px-3 text-sm focus:border-market-ink focus:outline-none focus:ring-2 focus:ring-market-amber/40';
const emailOk = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e.trim());

/**
 * Customer sign-in and sign-up (PRD §6.2, owner's decision): an email and a
 * 6-digit code each time. No password; a new email simply creates an account.
 */
export function CustomerSignIn({ intro }: {intro?: string;}) {
  const auth = useAuth();
  const [email, setEmail] = useState('');
  const [sentTo, setSentTo] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [wait, setWait] = useState(0);
  const codeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const send = () => {
    setBusy(true);
    setError('');
    api('/auth/email/start', { body: { email: email.trim() } }).
    then(() => {
      setSentTo(email.trim().toLowerCase());
      setCode('');
      setWait(RESEND_AFTER_S);
      requestAnimationFrame(() => codeRef.current?.focus());
    }).
    catch((e: unknown) => setError(errorMessage(e))).
    finally(() => setBusy(false));
  };

  const verify = (value = code) => {
    setBusy(true);
    setError('');
    api<{user: User;}>('/auth/email/verify', { body: { email: sentTo, code: value } }).
    then((r) => auth.signedIn(r.user)).
    catch((e: unknown) => {setError(errorMessage(e));setBusy(false);});
  };

  return (
    <div>
      {intro && <p className="text-sm text-neutral-700">{intro}</p>}
      {!sentTo ?
      <form className="mt-4 flex flex-col gap-3 sm:flex-row" onSubmit={(e) => {e.preventDefault();send();}}>
          <label htmlFor="signin-email" className="sr-only">Email address</label>
          <input id="signin-email" type="email" autoComplete="email" inputMode="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} className={input} required />
          <button type="submit" disabled={busy || !emailOk(email)} className={`${btnPrimary} shrink-0`}>
            <MailIcon className="h-4 w-4" aria-hidden="true" />
            {busy ? 'Sending…' : 'Email me a code'}
          </button>
        </form> :

      <form className="mt-4" onSubmit={(e) => {e.preventDefault();verify();}}>
          <p className="text-sm text-neutral-700">We sent a 6-digit code to <strong className="font-medium">{sentTo}</strong>. It works for 15 minutes; check your spam folder if you can’t see it.</p>
          <div className="mt-3 flex flex-col gap-3 sm:flex-row">
            <label htmlFor="signin-code" className="sr-only">6-digit code</label>
            <input
            id="signin-code"
            ref={codeRef}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            placeholder="123456"
            value={code}
            onChange={(e) => {
              const v = e.target.value.replace(/\D/g, '');
              setCode(v);
              if (v.length === 6 && !busy) verify(v);
            }}
            className={`${input} max-w-[180px] tracking-[0.3em]`}
            required />

            <button type="submit" disabled={busy || code.length !== 6} className={btnPrimary}>{busy ? 'Checking…' : 'Sign in'}</button>
          </div>
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-neutral-600">
            <button type="button" disabled={busy || wait > 0} onClick={send} className="underline underline-offset-2 hover:text-market-ink disabled:no-underline disabled:opacity-60">
              {wait > 0 ? `Resend code in ${wait}s` : 'Resend code'}
            </button>
            <button type="button" onClick={() => {setSentTo('');setCode('');setError('');}} className="underline underline-offset-2 hover:text-market-ink">Use a different email</button>
            {DEV_TOOLS &&
          <button type="button" className="inline-flex items-center gap-1 underline underline-offset-2" onClick={() => void latestEmailCode(sentTo, 'sign_in').then((c) => {if (c) {setCode(c);verify(c);}})}>
                <FlaskConicalIcon className="h-3.5 w-3.5" aria-hidden="true" /> Fill code (test site)
              </button>
          }
          </div>
        </form>
      }
      {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
      <p className="mt-4 text-xs text-neutral-500">New to WakaTrade? The same steps create your account. No password needed.</p>
    </div>);

}
