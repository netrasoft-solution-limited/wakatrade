import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2Icon, ClockIcon, StoreIcon, XCircleIcon } from 'lucide-react';
import { CustomerSignIn } from '../components/storefront/CustomerSignIn';
import { StoreLayout } from '../components/storefront/StoreLayout';
import { nigerianStates } from '../data/catalogue';
import { api, errorMessage } from '../lib/api';
import { latestEmailCode } from '../lib/devEmail';
import { DEV_TOOLS } from '../lib/devTools';
import { formatPhone } from '../lib/format';
import { useAuth } from '../state/AuthStore';

const btnPrimary = 'inline-flex h-11 items-center justify-center gap-2 rounded-sm bg-market-ink px-6 text-sm font-semibold text-white hover:bg-black disabled:opacity-50';
const btnSecondary = 'inline-flex h-11 items-center justify-center rounded-sm border border-neutral-300 px-4 text-sm font-medium hover:bg-neutral-50 disabled:opacity-50';
const input = 'mt-1.5 h-11 w-full rounded-sm border border-neutral-300 bg-white px-3 text-sm focus:border-market-ink focus:outline-none focus:ring-2 focus:ring-market-amber/40';

type Application = {
  id: string;
  slug: string;
  name: string;
  status: 'PENDING_VERIFICATION' | 'APPROVED' | 'SUSPENDED' | 'REJECTED';
  reviewNote: string | null;
  contactEmail: string | null;
};

/** "Sell on WakaTrade": apply for a store (PRD §8.1). */
export function SellPage() {
  const auth = useAuth();
  const [submitted, setSubmitted] = useState<Application | null>(null);
  const existing = auth.user?.merchants[0];

  return (
    <StoreLayout>
      <div className="mx-auto max-w-[760px] px-5 py-8">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-lg bg-market-amber text-market-ink">
            <StoreIcon className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <h1 className="text-3xl font-medium">Sell on WakaTrade</h1>
            <p className="text-sm text-neutral-600">Reach customers on the web and WhatsApp. Get paid securely through Paystack.</p>
          </div>
        </div>

        <div className="mt-8">
          {auth.user === undefined ?
          <p className="py-16 text-center text-sm text-neutral-600">Loading…</p> :
          !auth.user ?
          <Panel>
              <h2 className="text-xl font-medium">Step 1: confirm your phone number</h2>
              <div className="mt-4">
                <CustomerSignIn intro="We use your WhatsApp number to send you new orders and updates. Sign in with it to start your application." />
              </div>
            </Panel> :
          submitted || existing ?
          <Status app={submitted} merchant={existing} /> :

          <ApplicationForm onDone={(a) => {
            setSubmitted(a);
            void auth.refresh();
          }} />
          }
        </div>
      </div>
    </StoreLayout>);

}

function Panel({ children }: {children: ReactNode;}) {
  return <section className="rounded border border-neutral-200 p-6">{children}</section>;
}

function Status({ app, merchant }: {app: Application | null;merchant?: {name: string;status: Application['status'];};}) {
  const status = app?.status ?? merchant?.status;
  const name = app?.name ?? merchant?.name;
  const next = (
    <Link to="/staff/login?next=/merchant/products" className={`${btnPrimary} mt-5`}>
      Sign in to Seller Centre
    </Link>);

  if (status === 'APPROVED')
  return (
    <Panel>
        <p className="flex items-center gap-2 text-lg font-medium"><CheckCircle2Icon className="h-5 w-5 text-[#128C4B]" aria-hidden="true" /> {name} is approved</p>
        <p className="mt-2 text-sm text-neutral-600">Sign in with your email and password to manage listings and orders.</p>
        {next}
      </Panel>);

  if (status === 'REJECTED')
  return (
    <Panel>
        <p className="flex items-center gap-2 text-lg font-medium"><XCircleIcon className="h-5 w-5 text-red-700" aria-hidden="true" /> We couldn’t approve {name} yet</p>
        <p className="mt-2 text-sm text-neutral-600">We emailed you the reason. Reply to that email with what’s missing and we’ll look again.</p>
      </Panel>);

  return (
    <Panel>
      <p className="flex items-center gap-2 text-lg font-medium"><ClockIcon className="h-5 w-5 text-amber-600" aria-hidden="true" /> Application received{name ? `: ${name}` : ''}</p>
      <p className="mt-2 text-sm text-neutral-600">
        Our team reviews new stores, usually within 2 working days. We’ll email you{app?.contactEmail ? ` at ${app.contactEmail}` : ''} and send a WhatsApp message when it’s decided.
      </p>
      <p className="mt-2 text-sm text-neutral-600">Meanwhile, sign in to Seller Centre and prepare your listings as drafts.</p>
      {next}
    </Panel>);

}

function ApplicationForm({ onDone }: {onDone: (a: Application) => void;}) {
  const auth = useAuth();
  const [f, setF] = useState({
    businessName: '',
    sells: '',
    state: '',
    city: '',
    businessAddress: '',
    offersPickup: true,
    cacNumber: '',
    ownerName: auth.user?.name && auth.user.name !== 'WakaTrade customer' ? auth.user.name : '',
    email: '',
    password: ''
  });
  const [code, setCode] = useState('');
  const [codeSentTo, setCodeSentTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = <K extends keyof typeof f,>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));

  const run = (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    fn().
    catch((e: unknown) => setError(errorMessage(e))).
    finally(() => setBusy(false));
  };

  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim());
  const codeCurrent = codeSentTo && codeSentTo === f.email.trim().toLowerCase();

  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={(e) => {
        e.preventDefault();
        run(async () => {
          const app = await api<Application>('/merchant/applications', {
            body: {
              ...f,
              email: f.email.trim(),
              cacNumber: f.cacNumber.trim() || undefined,
              emailCode: code
            }
          });
          onDone(app);
        });
      }}>

      <Panel>
        <h2 className="text-xl font-medium">Your business</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Field label="Business name" id="biz-name">
            <input id="biz-name" className={input} value={f.businessName} onChange={(e) => set('businessName', e.target.value)} minLength={2} maxLength={80} required />
          </Field>
          <Field label="What do you sell?" id="biz-sells" hint="e.g. Phones and accessories, or Ankara fabrics">
            <input id="biz-sells" className={input} value={f.sells} onChange={(e) => set('sells', e.target.value)} minLength={3} maxLength={120} required />
          </Field>
          <Field label="State" id="biz-state">
            <select id="biz-state" className={input} value={f.state} onChange={(e) => set('state', e.target.value)} required>
              <option value="">Choose a state</option>
              {nigerianStates.map((s) => <option key={s}>{s}</option>)}
            </select>
          </Field>
          <Field label="City or town" id="biz-city">
            <input id="biz-city" className={input} value={f.city} onChange={(e) => set('city', e.target.value)} minLength={2} maxLength={60} required />
          </Field>
          <div className="sm:col-span-2">
            <Field label="Business address" id="biz-address">
              <input id="biz-address" className={input} value={f.businessAddress} onChange={(e) => set('businessAddress', e.target.value)} minLength={5} maxLength={200} required />
            </Field>
            <label className="mt-3 flex items-center gap-2 text-sm">
              <input type="checkbox" checked={f.offersPickup} onChange={(e) => set('offersPickup', e.target.checked)} className="h-4 w-4 accent-market-ink" />
              Customers can pick up orders at this address
            </label>
          </div>
          <Field label="CAC number (optional)" id="biz-cac" hint="RC… or BN… if your business is registered">
            <input id="biz-cac" className={input} value={f.cacNumber} onChange={(e) => set('cacNumber', e.target.value)} maxLength={12} />
          </Field>
        </div>
      </Panel>

      <Panel>
        <h2 className="text-xl font-medium">You</h2>
        <p className="mt-1 text-sm text-neutral-600">
          You’ll sign in to Seller Centre with this email and password. Your WhatsApp number is {auth.user?.phone ? formatPhone(auth.user.phone) : 'confirmed'}.
        </p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Field label="Your full name" id="owner-name">
            <input id="owner-name" className={input} value={f.ownerName} onChange={(e) => set('ownerName', e.target.value)} minLength={2} maxLength={80} required />
          </Field>
          <div className="sm:col-span-2">
            <Field label="Email" id="owner-email">
              <div className="flex gap-2">
                <input id="owner-email" type="email" autoComplete="email" className={input} value={f.email} onChange={(e) => set('email', e.target.value)} required />
                <button
                  type="button"
                  className={`${btnSecondary} mt-1.5 shrink-0`}
                  disabled={!emailOk || busy}
                  onClick={() => run(async () => {
                    await api('/auth/email/code', { body: { email: f.email.trim() } });
                    setCodeSentTo(f.email.trim().toLowerCase());
                    setCode('');
                  })}>

                  {codeCurrent ? 'Resend code' : 'Send code'}
                </button>
              </div>
            </Field>
            {codeCurrent &&
            <div className="mt-3">
                <Field label="6-digit code from the email" id="owner-code" hint="It expires in 15 minutes. Check your spam folder if you can’t see it.">
                  <input id="owner-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} className={`${input} max-w-[160px] tracking-widest`} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} required />
                </Field>
                {DEV_TOOLS &&
              <button type="button" className="mt-1.5 text-xs underline" onClick={() => run(async () => setCode((await latestEmailCode(f.email, 'verify_email')) ?? ''))}>
                    Fill code (test site)
                  </button>
              }
              </div>
            }
          </div>
          <Field label="Password" id="owner-password" hint="At least 10 characters.">
            <input id="owner-password" type="password" autoComplete="new-password" className={input} value={f.password} onChange={(e) => set('password', e.target.value)} minLength={10} maxLength={200} required />
          </Field>
        </div>
      </Panel>

      {error && <p role="alert" className="rounded-sm border border-red-300 bg-red-50 p-4 text-sm text-red-800">{error}</p>}
      <div className="flex flex-wrap items-center gap-4">
        <button type="submit" className={btnPrimary} disabled={busy || !codeCurrent || code.length !== 6}>
          {busy ? 'Please wait…' : 'Submit application'}
        </button>
        {!codeCurrent && <p className="text-sm text-neutral-600">Confirm your email with a code to submit.</p>}
      </div>
      <p className="text-xs text-neutral-500">
        By applying you agree to our <Link to="/terms" className="underline">Terms of use</Link>, including the rules for sellers, and our <Link to="/privacy" className="underline">Privacy policy</Link>.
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
