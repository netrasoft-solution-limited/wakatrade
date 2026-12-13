import { useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CheckCircle2Icon, ClockIcon, XCircleIcon } from 'lucide-react';
import { SellerLayout } from '../../components/seller/SellerLayout';
import { nigerianStates } from '../../data/catalogue';
import { api, errorMessage } from '../../lib/api';
import { latestEmailCode } from '../../lib/devEmail';
import { DEV_TOOLS } from '../../lib/devTools';
import { useAuth, type MerchantStatus } from '../../state/AuthStore';

const input = 'mt-1.5 h-11 w-full rounded-lg border border-line bg-white px-3 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20';
const btnPrimary = 'inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-brand-dark px-6 text-sm font-semibold text-white hover:bg-brand disabled:opacity-50';
const btnSecondary = 'inline-flex h-11 items-center justify-center rounded-lg border border-line px-4 text-sm font-medium hover:bg-canvas disabled:opacity-50';
const emailOk = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e.trim());

/** /sell/start: sign up to sell with an email (no phone needed). */
export function SellerSignup() {
  const auth = useAuth();
  const store = auth.user?.merchants[0];
  return (
    <SellerLayout cta={false}>
      <div className="mx-auto max-w-2xl px-4 py-10 sm:px-6">
        <h1 className="text-3xl font-semibold tracking-tight">{store ? 'Your store' : 'Start selling on WakaTrade'}</h1>
        {!store && <p className="mt-2 text-neutral-600">Create your seller account with your email. You can add products as soon as you’ve signed up; we review new stores, usually within 2 working days.</p>}
        <div className="mt-8">
          {auth.user === undefined ?
          <p className="py-16 text-center text-sm text-neutral-600" aria-busy="true">Loading…</p> :
          store ?
          <Status name={store.name} status={store.status} /> :
          <SignupForm presetEmail={auth.user?.email ?? ''} presetName={auth.user?.name && auth.user.name !== 'WakaTrade customer' ? auth.user.name : ''} />
          }
        </div>
      </div>
    </SellerLayout>);

}

function Panel({ children }: {children: ReactNode;}) {
  return <section className="rounded-2xl border border-line p-6">{children}</section>;
}

function Status({ name, status }: {name: string;status: MerchantStatus;}) {
  const go = <Link to="/merchant/overview" className={`${btnPrimary} mt-5`}>Go to Seller Centre</Link>;
  if (status === 'APPROVED')
  return <Panel><p className="flex items-center gap-2 text-lg font-medium"><CheckCircle2Icon className="h-5 w-5 text-brand-dark" aria-hidden="true" />{name} is approved and selling</p>{go}</Panel>;
  if (status === 'REJECTED')
  return (
    <Panel>
        <p className="flex items-center gap-2 text-lg font-medium"><XCircleIcon className="h-5 w-5 text-red-700" aria-hidden="true" />We couldn’t approve {name} yet</p>
        <p className="mt-2 text-sm text-neutral-600">We emailed you the reason. Open Help in Seller Centre to send us what’s missing.</p>
        <Link to="/merchant/help?new=1" className={`${btnPrimary} mt-5`}>Contact support</Link>
      </Panel>);
  if (status === 'SUSPENDED')
  return <Panel><p className="flex items-center gap-2 text-lg font-medium"><XCircleIcon className="h-5 w-5 text-red-700" aria-hidden="true" />{name} is suspended</p><p className="mt-2 text-sm text-neutral-600">See the reason in Seller Centre and contact support from Help.</p>{go}</Panel>;
  return (
    <Panel>
      <p className="flex items-center gap-2 text-lg font-medium"><ClockIcon className="h-5 w-5 text-amber-600" aria-hidden="true" />{name} is being reviewed</p>
      <p className="mt-2 text-sm text-neutral-600">Usually within 2 working days; we’ll email you. Meanwhile, add your products, delivery fees and payout bank account.</p>
      {go}
    </Panel>);

}

function SignupForm({ presetEmail, presetName }: {presetEmail: string;presetName: string;}) {
  const auth = useAuth();
  const navigate = useNavigate();
  const [f, setF] = useState({
    businessName: '',
    sells: '',
    state: '',
    city: '',
    businessAddress: '',
    offersPickup: true,
    cacNumber: '',
    ownerName: presetName,
    email: presetEmail,
    password: ''
  });
  const [code, setCode] = useState('');
  const [sentTo, setSentTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = <K extends keyof typeof f,>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const codeCurrent = !!sentTo && sentTo === f.email.trim().toLowerCase();

  const run = (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    fn().catch((e: unknown) => setError(errorMessage(e))).finally(() => setBusy(false));
  };

  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={(e) => {
        e.preventDefault();
        run(async () => {
          await api('/merchant/signup', {
            body: { ...f, email: f.email.trim(), cacNumber: f.cacNumber.trim() || undefined, emailCode: code }
          });
          await auth.refresh();
          navigate('/merchant/overview', { replace: true });
        });
      }}>

      <Panel>
        <h2 className="text-lg font-semibold">1. Your email</h2>
        <p className="mt-1 text-sm text-neutral-600">You’ll sign in to Seller Centre with this email, and we’ll send new orders and payouts here.</p>
        <div className="mt-4">
          <Field label="Email" id="owner-email">
            <div className="flex gap-2">
              <input id="owner-email" type="email" autoComplete="email" className={input} value={f.email} onChange={(e) => set('email', e.target.value)} required />
              <button type="button" className={`${btnSecondary} mt-1.5 shrink-0`} disabled={!emailOk(f.email) || busy}
              onClick={() => run(async () => {
                await api('/merchant/signup/code', { body: { email: f.email.trim() } });
                setSentTo(f.email.trim().toLowerCase());
                setCode('');
              })}>
                {codeCurrent ? 'Resend code' : 'Send code'}
              </button>
            </div>
          </Field>
          {codeCurrent &&
          <div className="mt-3">
              <Field label="6-digit code from the email" id="owner-code" hint="It works for 15 minutes. Check your spam folder if you can’t see it.">
                <input id="owner-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} className={`${input} max-w-[160px] tracking-widest`} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} required />
              </Field>
              {DEV_TOOLS && <button type="button" className="mt-1.5 text-xs underline" onClick={() => run(async () => setCode((await latestEmailCode(f.email, 'seller_signup')) ?? ''))}>Fill code (test site)</button>}
            </div>
          }
        </div>
      </Panel>

      <Panel>
        <h2 className="text-lg font-semibold">2. Your business</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Field label="Business name" id="biz-name"><input id="biz-name" className={input} value={f.businessName} onChange={(e) => set('businessName', e.target.value)} minLength={2} maxLength={80} required /></Field>
          <Field label="What do you sell?" id="biz-sells" hint="e.g. Phones and accessories, or Ankara fabrics"><input id="biz-sells" className={input} value={f.sells} onChange={(e) => set('sells', e.target.value)} minLength={3} maxLength={120} required /></Field>
          <Field label="State" id="biz-state">
            <select id="biz-state" className={input} value={f.state} onChange={(e) => set('state', e.target.value)} required>
              <option value="">Choose a state</option>
              {nigerianStates.map((s) => <option key={s}>{s}</option>)}
            </select>
          </Field>
          <Field label="City or town" id="biz-city"><input id="biz-city" className={input} value={f.city} onChange={(e) => set('city', e.target.value)} minLength={2} maxLength={60} required /></Field>
          <div className="sm:col-span-2">
            <Field label="Business address" id="biz-address"><input id="biz-address" className={input} value={f.businessAddress} onChange={(e) => set('businessAddress', e.target.value)} minLength={5} maxLength={200} required /></Field>
            <label className="mt-3 flex items-center gap-2 text-sm">
              <input type="checkbox" checked={f.offersPickup} onChange={(e) => set('offersPickup', e.target.checked)} className="h-4 w-4 accent-brand" />
              Customers can pick up orders at this address
            </label>
          </div>
          <Field label="CAC number (optional)" id="biz-cac" hint="RC… or BN… if your business is registered"><input id="biz-cac" className={input} value={f.cacNumber} onChange={(e) => set('cacNumber', e.target.value)} maxLength={12} /></Field>
        </div>
      </Panel>

      <Panel>
        <h2 className="text-lg font-semibold">3. You</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Field label="Your full name" id="owner-name"><input id="owner-name" autoComplete="name" className={input} value={f.ownerName} onChange={(e) => set('ownerName', e.target.value)} minLength={2} maxLength={80} required /></Field>
          <Field label="Password for Seller Centre" id="owner-password" hint="At least 10 characters."><input id="owner-password" type="password" autoComplete="new-password" className={input} value={f.password} onChange={(e) => set('password', e.target.value)} minLength={10} maxLength={200} required /></Field>
        </div>
      </Panel>

      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</p>}
      <div className="flex flex-wrap items-center gap-4">
        <button type="submit" className={btnPrimary} disabled={busy || !codeCurrent || code.length !== 6}>{busy ? 'Please wait…' : 'Create my store'}</button>
        {!codeCurrent && <p className="text-sm text-neutral-600">Confirm your email with a code first.</p>}
      </div>
      <p className="text-xs text-neutral-500">
        By signing up you agree to our <Link to="/terms" className="underline">Terms of use</Link>, including the rules for sellers, and our <Link to="/privacy" className="underline">Privacy policy</Link>. Already selling? <Link to="/staff/login?next=/merchant/overview" className="underline">Sign in</Link>.
      </p>
    </form>);

}

function Field({ label, id, hint, children }: {label: string;id: string;hint?: string;children: ReactNode;}) {
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium">{label}</label>
      {children}
      {hint && <p className="mt-1.5 text-xs text-neutral-500">{hint}</p>}
    </div>);

}
