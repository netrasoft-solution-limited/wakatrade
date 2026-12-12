import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CheckCircle2Icon, LandmarkIcon, LockIcon, MailIcon, PlusIcon, SettingsIcon, Trash2Icon, UserIcon } from 'lucide-react';
import { PortalHeader } from '../components/portal/PortalHeader';
import { PortalSidebar } from '../components/portal/PortalSidebar';
import { LoadProblem } from '../components/storefront/LoadState';
import { nigerianStates } from '../data/catalogue';
import { useApi } from '../hooks/useApi';
import { api, errorMessage, naira, toKobo } from '../lib/api';
import { formatPhone } from '../lib/format';

type Settings = {
  you: {role: 'OWNER' | 'STAFF';};
  profile: {slug: string;name: string;status: string;description: string;sells: string;city: string;state: string;businessAddress: string;contactPhone: string | null;contactEmail: string | null;cacNumber: string | null;};
  delivery: {pickupAddress: string | null;rates: {state: string;feeKobo: number;etaText: string;}[];};
  team: {
    members: {userId: string;name: string;email: string | null;phone: string | null;role: 'OWNER' | 'STAFF';you: boolean;}[];
    invites: {id: string;name: string;email: string;role: string;expiresAt: string;}[];
  };
  payout: {bankCode: string;bankName: string;accountNumber: string;accountName: string;verifiedAt: string;} | null;
};

type Tab = 'store' | 'delivery' | 'team' | 'payouts';
const TABS: {id: Tab;label: string;}[] = [
{ id: 'store', label: 'Store' },
{ id: 'delivery', label: 'Delivery & pickup' },
{ id: 'team', label: 'Team' },
{ id: 'payouts', label: 'Payouts' }];


const input = 'mt-1.5 h-10 w-full rounded-lg border border-line bg-white px-3 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20 disabled:bg-canvas disabled:text-neutral-500';
const btnPrimary = 'inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-brand-dark px-4 text-sm font-medium text-white hover:bg-brand disabled:cursor-not-allowed disabled:opacity-50';
const btnSecondary = 'inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-line bg-white px-4 text-sm font-medium hover:bg-canvas disabled:opacity-50';

/** Seller Centre → Settings (PRD §8.2). Everyone on the team can see; owners change. */
export function MerchantSettings() {
  const [params, setParams] = useSearchParams();
  const tab = TABS.find((t) => t.id === params.get('tab'))?.id ?? 'store';
  const res = useApi<Settings>('/merchant/settings');
  const s = res.data;
  const owner = s?.you.role === 'OWNER';

  return (
    <div className="flex min-h-screen w-full bg-canvas font-sans text-ink">
      <PortalSidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <PortalHeader crumbs={[{ label: 'Settings', icon: SettingsIcon }]} />
        <main className="mx-auto w-full max-w-4xl flex-1 p-4 sm:p-6">
          <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
          <p className="mt-1 text-sm text-neutral-600">Your store details, where you deliver, who helps you, and where your money goes.</p>

          <div role="tablist" aria-label="Settings sections" className="mt-6 flex flex-wrap gap-1 border-b border-line">
            {TABS.map((t) =>
            <button
              key={t.id}
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setParams({ tab: t.id }, { replace: true })}
              className={`-mb-px h-10 border-b-2 px-3 text-sm font-medium ${tab === t.id ? 'border-brand-dark text-brand-dark' : 'border-transparent text-neutral-600 hover:text-ink'}`}>

                {t.label}
              </button>
            )}
          </div>

          {s && !owner &&
          <p className="mt-4 flex items-center gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-950">
              <LockIcon className="h-4 w-4 shrink-0" aria-hidden="true" /> Only the store owner can change settings. You can view them.
            </p>
          }

          <div className="mt-6">
            {res.error ?
            <LoadProblem error={res.error} onRetry={() => void res.reload()} /> :
            !s ?
            <p className="rounded-2xl border border-line bg-white px-6 py-16 text-center text-sm text-neutral-600" aria-busy="true">Loading…</p> :
            tab === 'store' ?
            <StoreTab s={s} owner={owner} onSaved={res.set} /> :
            tab === 'delivery' ?
            <DeliveryTab s={s} owner={owner} onSaved={res.set} /> :
            tab === 'team' ?
            <TeamTab s={s} owner={owner} onSaved={res.set} /> :

            <PayoutsTab s={s} owner={owner} onSaved={res.set} />
            }
          </div>
        </main>
      </div>
    </div>);

}

type TabProps = {s: Settings;owner: boolean;onSaved: (s: Settings) => void;};

/** Save state shared by the forms: busy, error, and a short "Saved" confirmation. */
function useSave(onSaved: (s: Settings) => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const run = (fn: () => Promise<Settings | void>, done = 'Saved') => {
    setBusy(true);
    setError('');
    setSaved('');
    fn().
    then((r) => {
      if (r) onSaved(r);
      setSaved(done);
    }).
    catch((e: unknown) => setError(errorMessage(e))).
    finally(() => setBusy(false));
  };
  const status =
  <div aria-live="polite">
      {error && <p role="alert" className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
      {saved && !error &&
    <p className="mt-4 flex items-center gap-2 text-sm text-brand-dark"><CheckCircle2Icon className="h-4 w-4" aria-hidden="true" /> {saved}</p>
    }
    </div>;

  return { busy, run, status, setSaved };
}

/* ---------- Store ---------- */

function StoreTab({ s, owner, onSaved }: TabProps) {
  const p = s.profile;
  const [f, setF] = useState({
    name: p.name,
    description: p.description,
    sells: p.sells,
    city: p.city,
    state: p.state,
    businessAddress: p.businessAddress,
    contactPhone: p.contactPhone ? formatPhone(p.contactPhone) : '',
    contactEmail: p.contactEmail ?? ''
  });
  const save = useSave(onSaved);
  const set = (k: keyof typeof f) => (e: {target: {value: string;};}) => setF((x) => ({ ...x, [k]: e.target.value }));

  return (
    <Card title="Store details" note={`Your store’s address on WakaTrade is /${p.slug}. CAC number: ${p.cacNumber ?? 'not given'}.`}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save.run(() => api<Settings>('/merchant/settings/profile', { method: 'PUT', body: f }));
        }}>

        <fieldset disabled={!owner} className="grid gap-4 sm:grid-cols-2">
          <Field label="Store name" id="st-name"><input id="st-name" className={input} value={f.name} onChange={set('name')} minLength={2} maxLength={80} required /></Field>
          <Field label="What you sell" id="st-sells"><input id="st-sells" className={input} value={f.sells} onChange={set('sells')} minLength={3} maxLength={120} required /></Field>
          <div className="sm:col-span-2">
            <Field label="About your store" id="st-desc" hint="Shown to customers on your store page. Up to 1,000 characters.">
              <textarea id="st-desc" rows={4} className={`${input} h-auto py-2`} value={f.description} onChange={set('description')} maxLength={1000} />
            </Field>
          </div>
          <Field label="State" id="st-state">
            <select id="st-state" className={input} value={f.state} onChange={set('state')} required>
              {nigerianStates.map((x) => <option key={x}>{x}</option>)}
            </select>
          </Field>
          <Field label="City or town" id="st-city"><input id="st-city" className={input} value={f.city} onChange={set('city')} minLength={2} maxLength={60} required /></Field>
          <div className="sm:col-span-2">
            <Field label="Business address" id="st-address"><input id="st-address" className={input} value={f.businessAddress} onChange={set('businessAddress')} minLength={5} maxLength={200} required /></Field>
          </div>
          <Field label="Customer contact phone" id="st-phone" hint="Optional. For customers’ questions about their orders.">
            <input id="st-phone" type="tel" className={input} value={f.contactPhone} onChange={set('contactPhone')} placeholder="0803 555 0142" />
          </Field>
          <Field label="Customer contact email" id="st-email" hint="Optional.">
            <input id="st-email" type="email" className={input} value={f.contactEmail} onChange={set('contactEmail')} />
          </Field>
        </fieldset>
        {save.status}
        {owner && <button type="submit" className={`${btnPrimary} mt-5`} disabled={save.busy}>{save.busy ? 'Saving…' : 'Save store details'}</button>}
      </form>
    </Card>);

}

/* ---------- Delivery & pickup ---------- */

type RateRow = {state: string;fee: string;eta: string;};

function DeliveryTab({ s, owner, onSaved }: TabProps) {
  const [rows, setRows] = useState<RateRow[]>(() =>
  s.delivery.rates.map((r) => ({ state: r.state, fee: String(naira(r.feeKobo)), eta: r.etaText }))
  );
  const [pickup, setPickup] = useState(s.delivery.pickupAddress !== null);
  const [pickupAddress, setPickupAddress] = useState(s.delivery.pickupAddress ?? s.profile.businessAddress);
  const save = useSave(onSaved);
  const used = new Set(rows.map((r) => r.state));
  const update = (i: number, k: keyof RateRow, v: string) => setRows((rs) => rs.map((r, j) => j === i ? { ...r, [k]: v } : r));

  // A real form, so the browser's checks run first: a blank fee is an error, never ₦0 by accident.
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.run(() =>
    api<Settings>('/merchant/settings/delivery', {
      method: 'PUT',
      body: {
        rates: rows.map((r) => ({ state: r.state, feeKobo: toKobo(Number(r.fee)), etaText: r.eta.trim() })),
        pickupAddress: pickup ? pickupAddress : null
      }
    })
    );
  };

  return (
    <form className="flex flex-col gap-6" onSubmit={submit}>
      <Card title="Delivery fees by state" note="Customers in states not listed here can’t choose delivery from you. Fees are added to the order at checkout.">
        <fieldset disabled={!owner}>
          {rows.length === 0 ?
          <p className="text-sm text-neutral-600">You don’t deliver anywhere yet.</p> :

          <div className="flex flex-col gap-3">
              <div className="hidden grid-cols-[1fr_140px_1fr_40px] gap-3 text-xs font-medium text-neutral-500 sm:grid">
                <span>State</span><span>Fee (₦)</span><span>Delivery time</span><span />
              </div>
              {rows.map((r, i) =>
            <div key={i} className="grid grid-cols-2 gap-3 sm:grid-cols-[1fr_140px_1fr_40px]">
                  <select aria-label="State" className={`${input} mt-0`} value={r.state} onChange={(e) => update(i, 'state', e.target.value)}>
                    {nigerianStates.filter((x) => x === r.state || !used.has(x)).map((x) => <option key={x}>{x}</option>)}
                  </select>
                  <input aria-label={`Fee for ${r.state} in naira`} inputMode="numeric" className={`${input} mt-0 tabular-nums`} value={r.fee} onChange={(e) => update(i, 'fee', e.target.value.replace(/[^\d]/g, ''))} required placeholder="0 = free" title="Enter the fee in naira; 0 means free delivery" />
                  <input aria-label={`Delivery time for ${r.state}`} className={`${input} mt-0`} value={r.eta} onChange={(e) => update(i, 'eta', e.target.value)} placeholder="e.g. 1–2 days" minLength={2} maxLength={40} required />
                  {owner &&
              <button type="button" aria-label={`Remove ${r.state}`} onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))} className="flex h-10 w-10 items-center justify-center rounded-lg text-neutral-500 hover:bg-canvas hover:text-red-700">
                      <Trash2Icon className="h-4 w-4" aria-hidden="true" />
                    </button>
              }
                </div>
            )}
            </div>
          }
          {owner && used.size < nigerianStates.length &&
          <button
            type="button"
            className={`${btnSecondary} mt-4`}
            onClick={() => setRows((rs) => [...rs, { state: nigerianStates.find((x) => !used.has(x)) ?? 'Lagos', fee: '', eta: '' }])}>

              <PlusIcon className="h-4 w-4" aria-hidden="true" /> Add a state
            </button>
          }
        </fieldset>
      </Card>

      <Card title="Pickup" note="Let customers collect orders from you for free.">
        <fieldset disabled={!owner}>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={pickup} onChange={(e) => setPickup(e.target.checked)} className="h-4 w-4 accent-brand" />
            Customers can pick up orders
          </label>
          {pickup &&
          <div className="mt-4">
              <Field label="Pickup address" id="pickup-address" hint="Shown to customers who choose pickup, after they pay.">
                <input id="pickup-address" className={input} value={pickupAddress} onChange={(e) => setPickupAddress(e.target.value)} minLength={5} maxLength={200} required />
              </Field>
            </div>
          }
        </fieldset>
      </Card>

      {save.status}
      {owner &&
      <div>
          <button type="submit" className={btnPrimary} disabled={save.busy}>
            {save.busy ? 'Saving…' : 'Save delivery & pickup'}
          </button>
        </div>
      }
    </form>);

}

/* ---------- Team ---------- */

function TeamTab({ s, owner, onSaved }: TabProps) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const save = useSave(onSaved);

  return (
    <div className="flex flex-col gap-6">
      <Card title="Team members" note="Staff can manage orders and listings. Only owners can change settings, the team and payouts.">
        <ul className="-mx-5 divide-y divide-line">
          {s.team.members.map((m) =>
          <li key={m.userId} className="flex items-center gap-3 px-5 py-3 text-sm">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-canvas text-neutral-600"><UserIcon className="h-4 w-4" aria-hidden="true" /></span>
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{m.name}{m.you && <span className="font-normal text-neutral-500"> (you)</span>}</span>
                <span className="block truncate text-xs text-neutral-500">{[m.email, m.phone && formatPhone(m.phone)].filter(Boolean).join(' · ')}</span>
              </span>
              <span className="rounded-full bg-canvas px-2.5 py-0.5 text-xs font-medium text-neutral-700">{m.role === 'OWNER' ? 'Owner' : 'Staff'}</span>
              {owner && m.role === 'STAFF' &&
            <button
              type="button"
              className="rounded-lg px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
              onClick={() => {
                if (window.confirm(`Remove ${m.name} from your team? They’ll be signed out straight away.`))
                save.run(() => api<Settings>(`/merchant/settings/team/members/${m.userId}`, { method: 'DELETE' }), `${m.name} was removed`);
              }}>

                  Remove
                </button>
            }
            </li>
          )}
        </ul>
      </Card>

      {s.team.invites.length > 0 &&
      <Card title="Invitations waiting">
          <ul className="-mx-5 divide-y divide-line">
            {s.team.invites.map((i) =>
          <li key={i.id} className="flex items-center gap-3 px-5 py-3 text-sm">
                <MailIcon className="h-4 w-4 shrink-0 text-neutral-500" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{i.name}</span>
                  <span className="block truncate text-xs text-neutral-500">{i.email} · link expires {new Date(i.expiresAt).toLocaleDateString('en-NG', { day: 'numeric', month: 'short' })}</span>
                </span>
                {owner &&
            <button type="button" className="rounded-lg px-2 py-1 text-xs font-medium text-neutral-700 hover:bg-canvas" onClick={() => save.run(() => api<Settings>(`/merchant/settings/team/invites/${i.id}`, { method: 'DELETE' }), 'Invitation withdrawn')}>
                    Withdraw
                  </button>
            }
              </li>
          )}
          </ul>
        </Card>
      }

      {owner &&
      <Card title="Invite someone" note="They’ll get an email with a link to set their password. The link works for 7 days.">
          <form
          className="grid gap-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            save.run(async () => {
              const r = await api<Settings>('/merchant/settings/team/invites', { body: { name, email } });
              setName('');
              setEmail('');
              return r;
            }, `Invitation sent to ${email.trim()}`);
          }}>

            <Field label="Name" id="inv-name"><input id="inv-name" className={input} value={name} onChange={(e) => setName(e.target.value)} minLength={2} maxLength={80} required /></Field>
            <Field label="Email" id="inv-email"><input id="inv-email" type="email" className={input} value={email} onChange={(e) => setEmail(e.target.value)} required /></Field>
            <button type="submit" className={btnPrimary} disabled={save.busy}>{save.busy ? 'Sending…' : 'Send invitation'}</button>
          </form>
        </Card>
      }
      {save.status}
    </div>);

}

/* ---------- Payouts ---------- */

function PayoutsTab({ s, owner, onSaved }: TabProps) {
  const banks = useApi<{code: string;name: string;}[]>(owner ? '/merchant/settings/payout/banks' : null);
  const [bankCode, setBankCode] = useState(s.payout?.bankCode ?? '');
  const [accountNumber, setAccountNumber] = useState('');
  const [found, setFound] = useState<{accountName: string;bankName: string;} | null>(null);
  const save = useSave(onSaved);
  // A different bank or number needs a fresh lookup.
  useEffect(() => {
    setFound(null);
  }, [bankCode, accountNumber]);

  return (
    <div className="flex flex-col gap-6">
      <Card title="Payout account" note="Your earnings are paid here. The account name comes from your bank, so you can check it’s yours.">
        {s.payout ?
        <div className="flex items-center gap-3 rounded-xl bg-canvas p-4">
            <LandmarkIcon className="h-5 w-5 shrink-0 text-neutral-600" aria-hidden="true" />
            <div className="text-sm">
              <p className="font-medium">{s.payout.accountName}</p>
              <p className="text-neutral-600">{s.payout.bankName} · {s.payout.accountNumber}</p>
            </div>
          </div> :

        <p className="rounded-xl bg-amber-50 p-4 text-sm text-amber-950">No payout account yet. Add one so WakaTrade can pay you.</p>
        }
      </Card>

      {owner &&
      <Card title={s.payout ? 'Change payout account' : 'Add payout account'} note="Every owner gets an email and WhatsApp message whenever this changes.">
          <form
          className="grid gap-4 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!found)
            save.run(async () => {
              setFound(await api<{accountName: string;bankName: string;}>('/merchant/settings/payout/resolve', { body: { bankCode, accountNumber } }));
            }, 'Account found — check the name below');else

            save.run(async () => {
              const r = await api<Settings>('/merchant/settings/payout', { method: 'PUT', body: { bankCode, accountNumber } });
              setAccountNumber('');
              return r;
            }, 'Payout account saved');
          }}>

            <Field label="Bank" id="po-bank">
              <select id="po-bank" className={input} value={bankCode} onChange={(e) => setBankCode(e.target.value)} required>
                <option value="">{banks.data ? 'Choose your bank' : 'Loading banks…'}</option>
                {banks.data?.map((b) => <option key={b.code} value={b.code}>{b.name}</option>)}
              </select>
            </Field>
            <Field label="Account number" id="po-number" hint="10 digits (NUBAN).">
              <input id="po-number" inputMode="numeric" maxLength={10} className={`${input} tabular-nums tracking-wider`} value={accountNumber} onChange={(e) => setAccountNumber(e.target.value.replace(/\D/g, ''))} required />
            </Field>
            {found &&
          <div className="sm:col-span-2 rounded-xl border border-brand/30 bg-brand-soft p-4 text-sm">
                <p className="text-neutral-700">Account name</p>
                <p className="mt-0.5 text-base font-semibold text-ink">{found.accountName}</p>
                <p className="mt-1 text-neutral-700">{found.bankName} · {accountNumber}. Is this you or your business?</p>
              </div>
          }
            <div className="sm:col-span-2 flex flex-wrap gap-3">
              <button type="submit" className={btnPrimary} disabled={save.busy || !bankCode || accountNumber.length !== 10}>
                {save.busy ? 'Please wait…' : found ? 'Yes, save this account' : 'Check account'}
              </button>
              {found && <button type="button" className={btnSecondary} onClick={() => setFound(null)}>Change details</button>}
            </div>
          </form>
          {save.status}
        </Card>
      }
      <p className="text-xs text-neutral-500">Payouts follow WakaTrade’s settlement schedule. See Finance for your balances.</p>
    </div>);

}

function Card({ title, note, children }: {title: string;note?: string;children: ReactNode;}) {
  return (
    <section className="rounded-2xl border border-line bg-white p-5">
      <h2 className="text-base font-semibold">{title}</h2>
      {note && <p className="mt-1 text-sm text-neutral-600">{note}</p>}
      <div className="mt-4">{children}</div>
    </section>);

}

function Field({ label, id, hint, children }: {label: string;id: string;hint?: string;children: ReactNode;}) {
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium">{label}</label>
      {children}
      {hint && <p className="mt-1 text-xs text-neutral-500">{hint}</p>}
    </div>);

}
