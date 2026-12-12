import type { ReactNode } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { useAuth, type Role } from '../../state/AuthStore';

/**
 * Keeps portal screens to signed-in staff with the right role. The API enforces
 * the same rules on every request; this only decides what to show.
 */
export function StaffGate({ role, children }: {role: Role | Role[];children: ReactNode;}) {
  const allowed = Array.isArray(role) ? role : [role];
  const auth = useAuth();
  const location = useLocation();
  if (auth.user === undefined)
  return <div className="flex min-h-screen items-center justify-center bg-canvas font-sans text-sm text-neutral-600">Loading…</div>;
  // Staff areas need a staff sign-in (email + password), not a phone sign-in.
  if (!auth.user || auth.user.sessionMethod !== 'password')
  return <Navigate to={`/staff/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  if (!allowed.some((r) => auth.user!.roles.includes(r)))
  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas px-4 font-sans text-ink">
        <div className="max-w-sm rounded-2xl border border-line bg-white p-6 text-center">
          <h1 className="text-lg font-semibold">You don’t have access to this</h1>
          <p className="mt-1 text-sm text-neutral-600">
            {allowed.includes('ADMIN') ? 'This area is for WakaTrade staff.' : 'This area is for merchants.'} You’re signed in as {auth.user.name}.
          </p>
          <div className="mt-5 flex justify-center gap-2">
            <Link to="/" className="inline-flex h-9 items-center rounded-lg border border-line px-4 text-sm font-medium">Go to shop</Link>
            <button type="button" onClick={() => void auth.logout()} className="h-9 rounded-lg bg-brand-dark px-4 text-sm font-medium text-white">
              Sign out
            </button>
          </div>
        </div>
      </div>);

  return <>{children}</>;
}
