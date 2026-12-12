import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { CheckCircle2Icon, UsersIcon } from 'lucide-react';
import { useApi } from '../hooks/useApi';
import { api, errorMessage } from '../lib/api';

type Invite = {store?: string;team?: string;name: string;email: string;role: string;hasAccount: boolean;expiresAt: string;};

/** A store's team (Seller Centre) or WakaTrade's own team (admin portal). */
const KINDS = {
  store: { api: '/staff-invites', heading: 'Join a store team', next: '/merchant/overview', cta: 'Sign in to Seller Centre' },
  platform: { api: '/platform-invites', heading: 'Join the WakaTrade team', next: '/admin', cta: 'Sign in to the admin portal' }
};

const input =
'mt-1.5 h-11 w-full rounded-lg border border-line bg-white px-3 text-sm text-ink focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20';

/** Accept a team invitation from the emailed link and set (or confirm) a password. */
export function StaffInviteAccept({ kind = 'store' }: {kind?: keyof typeof KINDS;}) {
  const k = KINDS[kind];
  const { token = '' } = useParams();
  const res = useApi<Invite>(`${k.api}/${encodeURIComponent(token)}`);
  const inv = res.data;
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas px-4 font-sans text-ink">
      <div className="w-full max-w-sm rounded-2xl border border-line bg-white p-6">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-soft text-brand-dark">
            <UsersIcon className="h-5 w-5" aria-hidden="true" />
          </span>
          <span className="text-lg font-semibold">{k.heading}</span>
        </div>

        {res.error ?
        <div className="mt-5">
            <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{res.error.message}</p>
            <Link to="/staff/login" className="mt-5 block text-center text-sm font-medium text-brand-dark hover:underline">Go to sign in</Link>
          </div> :
        !inv ?
        <p className="mt-5 text-sm text-neutral-600" aria-busy="true">Checking your invitation…</p> :
        done ?
        <div className="mt-5" role="status">
            <p className="flex items-start gap-2 text-sm text-neutral-700">
              <CheckCircle2Icon className="mt-0.5 h-4 w-4 shrink-0 text-brand-dark" aria-hidden="true" />
              {inv.store ? `You’re on the ${inv.store} team.` : `You’ve joined WakaTrade as ${inv.role === 'ADMIN' ? 'an administrator' : 'a support agent'}.`} Sign in with {inv.email} to start.
            </p>
            <Link to={`/staff/login?next=${k.next}`} className="mt-5 flex h-11 w-full items-center justify-center rounded-lg bg-brand-dark text-sm font-medium text-white hover:bg-brand">
              {k.cta}
            </Link>
          </div> :

        <form
          className="mt-5"
          onSubmit={(e) => {
            e.preventDefault();
            setBusy(true);
            setError('');
            api(`${k.api}/${encodeURIComponent(token)}/accept`, {
              body: { password, ...(name.trim() ? { name: name.trim() } : {}) }
            }).
            then(() => setDone(true)).
            catch((err: unknown) => setError(errorMessage(err))).
            finally(() => setBusy(false));
          }}>

            <p className="text-sm text-neutral-700">
              Hi {inv.name.split(' ')[0]} — {inv.store ?
              <>you’ve been invited to help run <strong>{inv.store}</strong> on WakaTrade Seller Centre.</> :
              <>you’ve been invited to join <strong>WakaTrade</strong> as {inv.role === 'ADMIN' ? 'an administrator' : 'a support agent'}.</>}
            </p>
            <p className="mt-3 text-sm text-neutral-600">Email: <span className="font-medium text-ink">{inv.email}</span></p>
            {inv.hasAccount ?
          <>
                <label className="mt-4 block text-sm font-medium" htmlFor="inv-password">Your current WakaTrade password</label>
                <input id="inv-password" type="password" autoComplete="current-password" className={input} value={password} onChange={(e) => setPassword(e.target.value)} required />
                <p className="mt-1.5 text-xs text-neutral-600">You already have a WakaTrade account with this email; confirm it’s you.</p>
              </> :

          <>
                <label className="mt-4 block text-sm font-medium" htmlFor="inv-name">Your name</label>
                <input id="inv-name" className={input} value={name} placeholder={inv.name} onChange={(e) => setName(e.target.value)} maxLength={80} />
                <label className="mt-4 block text-sm font-medium" htmlFor="inv-new-password">Choose a password</label>
                <input id="inv-new-password" type="password" autoComplete="new-password" minLength={10} className={input} value={password} onChange={(e) => setPassword(e.target.value)} required />
                <p className="mt-1.5 text-xs text-neutral-600">At least 10 characters.</p>
              </>
          }
            {error && <p role="alert" className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
            <button type="submit" disabled={busy} className="mt-5 h-11 w-full rounded-lg bg-brand-dark text-sm font-medium text-white hover:bg-brand disabled:opacity-60">
              {busy ? 'Please wait…' : 'Join the team'}
            </button>
          </form>
        }
      </div>
    </div>);

}
