import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2Icon, KeyRoundIcon } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { DEV_TOOLS } from '../lib/devTools';
import { latestEmailCode } from '../lib/devEmail';

const input =
'mt-1.5 h-11 w-full rounded-lg border border-line bg-white px-3 text-sm text-ink focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20';

/** Forgot password for merchants and staff: a 6-digit code by email, then a new password. */
export function StaffResetPassword() {
  const [step, setStep] = useState<'email' | 'code' | 'done'>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const go = (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    fn().
    catch((e: unknown) => setError(errorMessage(e))).
    finally(() => setBusy(false));
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas px-4 font-sans text-ink">
      <div className="w-full max-w-sm rounded-2xl border border-line bg-white p-6">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-soft text-brand-dark">
            <KeyRoundIcon className="h-5 w-5" aria-hidden="true" />
          </span>
          <span className="text-lg font-semibold">Reset your password</span>
        </div>

        {step === 'done' ?
        <div className="mt-5" role="status">
            <p className="flex items-start gap-2 text-sm text-neutral-700">
              <CheckCircle2Icon className="mt-0.5 h-4 w-4 shrink-0 text-brand-dark" aria-hidden="true" />
              Your password is changed, and you’ve been signed out on every device. Sign in with the new password.
            </p>
            <Link to="/staff/login" className="mt-5 flex h-11 w-full items-center justify-center rounded-lg bg-brand-dark text-sm font-medium text-white hover:bg-brand">
              Go to sign in
            </Link>
          </div> :

        <form
          className="mt-5"
          onSubmit={(e) => {
            e.preventDefault();
            if (step === 'email')
            go(async () => {
              await api('/auth/password/forgot', { body: { email: email.trim() } });
              setStep('code');
            });else

            go(async () => {
              await api('/auth/password/reset', { body: { email: email.trim(), code, password } });
              setStep('done');
            });
          }}>

            {step === 'email' ?
          <>
                <p className="text-sm text-neutral-600">Enter the email you use for Seller Centre or the admin portal. We’ll send you a 6-digit code.</p>
                <label className="mt-4 block text-sm font-medium" htmlFor="reset-email">Email</label>
                <input id="reset-email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} className={input} required />
              </> :

          <>
                <p className="text-sm text-neutral-600">
                  If <strong>{email.trim()}</strong> has a WakaTrade staff or merchant account, a code is on its way. It expires in 15 minutes.
                </p>
                <label className="mt-4 block text-sm font-medium" htmlFor="reset-code">6-digit code</label>
                <input
              id="reset-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              className={`${input} max-w-[160px] tracking-widest`}
              required />

                {DEV_TOOLS &&
            <button type="button" className="mt-1.5 block text-xs underline" onClick={() => go(async () => setCode((await latestEmailCode(email, 'reset_password')) ?? ''))}>
                    Fill code (test site)
                  </button>
            }
                <label className="mt-4 block text-sm font-medium" htmlFor="reset-password">New password</label>
                <input id="reset-password" type="password" autoComplete="new-password" minLength={10} value={password} onChange={(e) => setPassword(e.target.value)} className={input} required aria-describedby="reset-password-hint" />
                <p id="reset-password-hint" className="mt-1.5 text-xs text-neutral-600">At least 10 characters.</p>
              </>
          }
            {error && <p role="alert" className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
            <button type="submit" disabled={busy || (step === 'code' && (code.length !== 6 || password.length < 10))} className="mt-5 h-11 w-full rounded-lg bg-brand-dark text-sm font-medium text-white hover:bg-brand disabled:opacity-60">
              {busy ? 'Please wait…' : step === 'email' ? 'Send code' : 'Set new password'}
            </button>
            {step === 'code' &&
          <button type="button" onClick={() => {setStep('email');setCode('');}} className="mt-3 w-full text-center text-sm text-neutral-600 hover:underline">
                Use a different email
              </button>
          }
          </form>
        }
        <p className="mt-5 border-t border-line pt-4 text-center text-sm text-neutral-600">
          <Link to="/staff/login" className="font-medium text-brand-dark hover:underline">Back to sign in</Link>
        </p>
      </div>
    </div>);

}
