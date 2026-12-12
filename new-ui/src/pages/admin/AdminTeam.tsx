import { useState } from 'react';
import { UsersIcon } from 'lucide-react';
import { AdminShell } from '../../components/admin/AdminShell';
import { Pill } from '../../components/merchant/OrderBadges';
import { useApi } from '../../hooks/useApi';
import { api, errorMessage } from '../../lib/api';

type StaffRole = 'ADMIN' | 'SUPPORT';
type Team = {
  members: {userId: string;name: string;email: string | null;role: StaffRole;you: boolean;}[];
  invites: {id: string;name: string;email: string;role: StaffRole;expiresAt: string;expired: boolean;}[];
};

const ROLES: {id: StaffRole;label: string;hint: string;}[] = [
{ id: 'ADMIN', label: 'Administrator', hint: 'Everything: merchants, listings, reviews, support, team and audit log.' },
{ id: 'SUPPORT', label: 'Support agent', hint: 'Seller support cases only.' }];

const roleLabel = (r: StaffRole) => ROLES.find((x) => x.id === r)!.label;
const field = 'mt-1 h-9 w-full rounded-lg border border-line bg-white px-3 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20';

/** Admin → Team: WakaTrade's own staff. Invite by email, change roles, remove. */
export function AdminTeam() {
  const res = useApi<Team>('/admin/team');
  const [team, setTeam] = useState<Team>();
  const t = team ?? res.data;
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  const run = (key: string, path: string, body: object = {}, confirmText?: string) => {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(key);
    setError('');
    api<Team>(path, { body }).
    then(setTeam).
    catch((e: unknown) => setError(errorMessage(e))).
    finally(() => setBusy(''));
  };

  return (
    <AdminShell crumbs={[{ label: 'Team', icon: UsersIcon }]}>
      <h1 className="text-2xl font-semibold tracking-tight">WakaTrade team</h1>
      <p className="mt-1 text-sm text-neutral-600">People who run WakaTrade. Invite them by email; they set their own password from the link. Changing or removing someone signs them out straight away.</p>

      {error && <p role="alert" className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}

      <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="flex min-w-0 flex-col gap-6">
          <section aria-labelledby="members-heading" className="rounded-2xl border border-line bg-white">
            <h2 id="members-heading" className="border-b border-line px-4 py-3 font-medium">Members</h2>
            {res.error ?
            <p role="alert" className="px-4 py-6 text-sm text-red-800">{res.error.message}</p> :
            !t ?
            <p className="px-4 py-10 text-center text-sm text-neutral-600" aria-busy="true">Loading…</p> :

            <ul className="divide-y divide-line">
                {t.members.map((m) =>
              <li key={m.userId} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                    <span className="min-w-0">
                      <span className="block text-sm font-medium">{m.name}{m.you && <span className="font-normal text-neutral-500"> (you)</span>}</span>
                      <span className="block text-xs text-neutral-500">{m.email ?? 'no email'}</span>
                    </span>
                    {m.you ?
                <Pill label={roleLabel(m.role)} tone={m.role === 'ADMIN' ? 'green' : 'blue'} /> :

                <span className="flex items-center gap-2">
                        <label htmlFor={`role-${m.userId}`} className="sr-only">Role for {m.name}</label>
                        <select id={`role-${m.userId}`} value={m.role} disabled={!!busy} onChange={(e) => run(m.userId, `/admin/team/members/${m.userId}/role`, { role: e.target.value }, `Make ${m.name} ${e.target.value === 'ADMIN' ? 'an administrator' : 'a support agent'}? They’ll be signed out.`)} className="h-8 rounded-lg border border-line bg-white px-2 text-sm">
                          {ROLES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
                        </select>
                        <button type="button" disabled={!!busy} onClick={() => run(m.userId, `/admin/team/members/${m.userId}/remove`, {}, `Remove ${m.name} from the WakaTrade team? They lose access straight away.`)} className="h-8 rounded-lg px-2 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50">
                          Remove
                        </button>
                      </span>
                }
                  </li>
              )}
              </ul>
            }
          </section>

          {t && t.invites.length > 0 &&
          <section aria-labelledby="invites-heading" className="rounded-2xl border border-line bg-white">
              <h2 id="invites-heading" className="border-b border-line px-4 py-3 font-medium">Invitations</h2>
              <ul className="divide-y divide-line">
                {t.invites.map((i) =>
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                    <span className="min-w-0">
                      <span className="block text-sm font-medium">{i.name} · {roleLabel(i.role)}</span>
                      <span className="block text-xs text-neutral-500">{i.email} · {i.expired ? 'expired, send a new one' : `link works until ${new Date(i.expiresAt).toLocaleDateString('en-NG', { day: 'numeric', month: 'short' })}`}</span>
                    </span>
                    <button type="button" disabled={!!busy} onClick={() => run(i.id, `/admin/team/invites/${i.id}/revoke`)} className="h-8 rounded-lg px-2 text-xs font-medium text-neutral-700 hover:bg-canvas disabled:opacity-50">Withdraw</button>
                  </li>
              )}
              </ul>
            </section>
          }
        </div>

        <InviteForm onSent={setTeam} />
      </div>
    </AdminShell>);

}

function InviteForm({ onSent }: {onSent: (t: Team) => void;}) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<StaffRole>('SUPPORT');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState('');

  return (
    <form
      aria-label="Invite someone"
      className="h-fit rounded-2xl border border-line bg-white p-4"
      onSubmit={(e) => {
        e.preventDefault();
        setBusy(true);
        setError('');
        setSent('');
        api<Team>('/admin/team/invites', { body: { name: name.trim(), email: email.trim(), role } }).
        then((t) => {onSent(t);setSent(email.trim());setName('');setEmail('');}).
        catch((err: unknown) => setError(errorMessage(err))).
        finally(() => setBusy(false));
      }}>

      <h2 className="font-medium">Invite someone</h2>
      <div className="mt-3 flex flex-col gap-3">
        <div>
          <label htmlFor="inv-name" className="text-xs font-medium">Name</label>
          <input id="inv-name" required minLength={2} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} className={field} />
        </div>
        <div>
          <label htmlFor="inv-email" className="text-xs font-medium">Email</label>
          <input id="inv-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className={field} />
        </div>
        <fieldset>
          <legend className="text-xs font-medium">Role</legend>
          {ROLES.map((r) =>
          <label key={r.id} className="mt-2 flex items-start gap-2 text-sm">
              <input type="radio" name="inv-role" className="mt-1" checked={role === r.id} onChange={() => setRole(r.id)} />
              <span><span className="font-medium">{r.label}</span><span className="block text-xs text-neutral-500">{r.hint}</span></span>
            </label>
          )}
        </fieldset>
      </div>
      {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
      {sent && <p role="status" className="mt-3 rounded-lg bg-brand-soft/60 px-3 py-2 text-sm text-brand-dark">Invitation sent to {sent}. The link works for 7 days.</p>}
      <button type="submit" disabled={busy} className="mt-4 h-9 w-full rounded-lg bg-brand-dark text-sm font-medium text-white hover:bg-brand disabled:opacity-50">{busy ? 'Sending…' : 'Send invitation'}</button>
    </form>);

}
