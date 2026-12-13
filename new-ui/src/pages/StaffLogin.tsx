import { useState } from 'react';
import { DEV_TOOLS } from '../lib/devTools';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { LockIcon, ShoppingBasketIcon } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { useAuth, type User } from '../state/AuthStore';

const home = (u: User) => u.roles.includes('ADMIN') ? '/admin' : '/merchant/overview';

/** Email and password for sellers (Seller Centre) and WakaTrade staff. Customers use an email code instead. */
export function StaffLogin() {
  const auth = useAuth();
  const navigate = useNavigate();
  const next = new URLSearchParams(useLocation().search).get('next');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const isStaff = auth.user?.roles.some((r) => r !== 'CUSTOMER');
  const staffSession = auth.user?.sessionMethod === 'password';
  if (auth.user && isStaff && staffSession) return <Navigate to={next?.startsWith('/') ? next : home(auth.user)} replace />;

  const input =
  'mt-1.5 h-11 w-full rounded-lg border border-line bg-white px-3 text-sm text-ink focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20';

  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas px-4 font-sans text-ink">
      <form
        className="w-full max-w-sm rounded-2xl border border-line bg-white p-6"
        onSubmit={(e) => {
          e.preventDefault();
          setBusy(true);
          setError('');
          api<{user: User;}>('/auth/login', { body: { email: email.trim(), password } }).
          then((r) => {
            auth.signedIn(r.user);
            navigate(next?.startsWith('/') ? next : home(r.user), { replace: true });
          }).
          catch((err: unknown) => setError(errorMessage(err))).
          finally(() => setBusy(false));
        }}>

        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-soft text-brand-dark">
            <ShoppingBasketIcon className="h-5 w-5" aria-hidden="true" />
          </span>
          <span className="text-lg font-semibold">WakaTrade Seller Centre</span>
        </div>
        <h1 className="mt-5 text-xl font-semibold tracking-tight">Sign in</h1>
        <p className="mt-1 text-sm text-neutral-600">For sellers and the WakaTrade team. Shopping? <Link to="/account" className="font-medium text-brand-dark hover:underline">Sign in as a customer</Link>.</p>
        {auth.user && !staffSession &&
        <p className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-950">
            {isStaff ?
          'You’re signed in as a customer. Seller Centre needs your email and password.' :
          'You’re signed in as a customer. Signing in here switches to your staff account.'}
          </p>
        }
        <label className="mt-5 block text-sm font-medium" htmlFor="staff-email">Email</label>
        <input id="staff-email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} className={input} required />
        <div className="mt-4 flex items-baseline justify-between">
          <label className="block text-sm font-medium" htmlFor="staff-password">Password</label>
          <Link to="/staff/reset" className="text-xs font-medium text-brand-dark hover:underline">Forgot password?</Link>
        </div>
        <input id="staff-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className={input} required />
        {error && <p role="alert" className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
        <button type="submit" disabled={busy} className="mt-5 flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-brand-dark text-sm font-medium text-white hover:bg-brand disabled:opacity-60">
          <LockIcon className="h-4 w-4" aria-hidden="true" />
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        <p className="mt-5 border-t border-line pt-4 text-center text-sm text-neutral-600">
          New to WakaTrade? <Link to="/sell/start" className="font-medium text-brand-dark hover:underline">Start selling</Link>
        </p>
        {DEV_TOOLS &&
        <p className="mt-4 text-xs text-neutral-500">
            Development accounts (password <span className="font-mono">wakatrade-dev-2026</span>): tolu@wakatrade.example (admin), adaeze@gadgethub.example, musa@abujatech.example, basirat@iyabasira.example.
          </p>
        }
      </form>
    </div>);

}
