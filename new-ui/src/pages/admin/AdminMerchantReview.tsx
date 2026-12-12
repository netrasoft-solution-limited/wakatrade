import { useState, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { StoreIcon } from 'lucide-react';
import { AdminShell } from '../../components/admin/AdminShell';
import { Pill } from '../../components/merchant/OrderBadges';
import { LoadProblem } from '../../components/storefront/LoadState';
import { useApi } from '../../hooks/useApi';
import { api, errorMessage } from '../../lib/api';
import { formatPhone } from '../../lib/format';
import type { MerchantStatus } from '../../state/AuthStore';
import { STATUS_LABEL, statusTone } from '../../data/merchantStatus';

type Detail = {
  id: string;
  slug: string;
  name: string;
  status: MerchantStatus;
  sells: string | null;
  city: string;
  state: string;
  businessAddress: string | null;
  pickupAddress: string | null;
  cacNumber: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  reviewedBy: string | null;
  reviewNote: string | null;
  suspendedAt: string | null;
  suspensionReason: string | null;
  products: number;
  team: {name: string;role: string;phone: string | null;email: string | null;phoneVerified: boolean;emailVerified: boolean;}[];
};

const when = (iso: string | null) =>
iso ? new Date(iso).toLocaleString('en-NG', { dateStyle: 'medium', timeStyle: 'short' }) : '—';

const CHECKS = [
'The business name and what they sell look genuine',
'The address is a real place in the state given',
'If a CAC number is given, it matches the business name (search.cac.gov.ng)'];


export function AdminMerchantReview() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const res = useApi<Detail>(`/admin/merchants/${id}`);
  const [mode, setMode] = useState<'approve' | 'reject'>('approve');
  const [checked, setChecked] = useState(CHECKS.map(() => false));
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const m = res.data;

  const decide = () => {
    if (mode === 'reject' && note.trim().length < 5) {
      setError('Tell the applicant what’s wrong or missing (at least 5 characters).');
      return;
    }
    setBusy(true);
    setError('');
    api<Detail>(`/admin/merchants/${id}/${mode}`, {
      body: mode === 'approve' ? note.trim() ? { note: note.trim() } : {} : { reason: note.trim() }
    }).
    then((d) => {
      res.set(d);
      navigate('/admin/merchants', { replace: true });
    }).
    catch((e: unknown) => setError(errorMessage(e))).
    finally(() => setBusy(false));
  };

  return (
    <AdminShell crumbs={[{ label: 'Merchants', icon: StoreIcon, to: '/admin/merchants' }, { label: m?.name ?? 'Application' }]}>
      {!m ?
      res.error ?
      <LoadProblem error={res.error} onRetry={() => void res.reload()} /> :
      <p className="rounded-2xl border border-line bg-white px-6 py-16 text-center text-sm text-neutral-600" aria-busy="true">Loading…</p> :

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
          <div className="flex flex-col gap-6">
            <div>
              <h1 className="flex flex-wrap items-center gap-3 text-2xl font-semibold tracking-tight">
                {m.name}
                <Pill label={STATUS_LABEL[m.status]} tone={statusTone(m.status)} />
              </h1>
              <p className="mt-1 text-sm text-neutral-600">Applied {when(m.submittedAt)} · store address /{m.slug}</p>
            </div>

            <Card title="Business">
              <Rows rows={[
            ['Sells', m.sells],
            ['Location', `${m.city}, ${m.state}`],
            ['Business address', m.businessAddress],
            ['Pickup', m.pickupAddress ? 'Yes, at the business address' : 'No pickup'],
            ['CAC number', m.cacNumber ?? 'Not registered / not given'],
            ['Listings prepared', String(m.products)]]
            } />
            </Card>

            <Card title="Owner and team">
              <ul className="divide-y divide-line">
                {m.team.map((t) =>
              <li key={`${t.name}-${t.role}`} className="py-3 text-sm first:pt-0 last:pb-0">
                    <p className="font-medium">{t.name} <span className="font-normal text-neutral-500">· {t.role === 'OWNER' ? 'Owner' : 'Staff'}</span></p>
                    <p className="mt-0.5 text-neutral-600">
                      {t.phone ? `${formatPhone(t.phone)} ${t.phoneVerified ? '(verified)' : '(not verified)'}` : 'No phone'}
                      {' · '}
                      {t.email ? `${t.email} ${t.emailVerified ? '(verified)' : '(not verified)'}` : 'No email'}
                    </p>
                  </li>
              )}
              </ul>
            </Card>

            {m.reviewedAt &&
          <Card title="Decision">
                <Rows rows={[
            ['Decided', when(m.reviewedAt)],
            ['By', m.reviewedBy],
            [m.status === 'REJECTED' ? 'Reason given' : 'Note', m.reviewNote ?? '—']]
            } />
              </Card>
          }
          </div>

          {(m.status === 'APPROVED' || m.status === 'SUSPENDED') &&
        <SuspendPanel m={m} onChanged={(d) => res.set(d)} />
        }

          {m.status === 'PENDING_VERIFICATION' &&
        <section className="h-fit rounded-2xl border border-line bg-white p-5">
              <h2 className="text-base font-semibold">Your decision</h2>
              <div role="tablist" className="mt-3 grid grid-cols-2 gap-1 rounded-lg bg-canvas p-1 text-sm">
                {(['approve', 'reject'] as const).map((x) =>
            <button key={x} role="tab" aria-selected={mode === x} onClick={() => {setMode(x);setError('');}} className={`h-8 rounded-md font-medium ${mode === x ? 'bg-white shadow-sm' : 'text-neutral-600'}`}>
                    {x === 'approve' ? 'Approve' : 'Reject'}
                  </button>
            )}
              </div>

              {mode === 'approve' &&
          <fieldset className="mt-4">
                  <legend className="text-sm font-medium">Confirm before approving</legend>
                  <div className="mt-2 flex flex-col gap-2.5">
                    {CHECKS.map((c, i) =>
              <label key={c} className="flex cursor-pointer items-start gap-2.5 text-sm">
                        <input type="checkbox" checked={checked[i]} onChange={() => setChecked((v) => v.map((x, j) => j === i ? !x : x))} className="mt-0.5 h-4 w-4 accent-brand" />
                        {c}
                      </label>
              )}
                  </div>
                </fieldset>
          }

              <label htmlFor="decision-note" className="mt-4 block text-sm font-medium">
                {mode === 'approve' ? 'Note to the merchant (optional)' : 'What’s wrong or missing?'}
              </label>
              <textarea
            id="decision-note"
            rows={4}
            maxLength={300}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-line bg-white px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20" />

              <p className="mt-1.5 text-xs text-neutral-600">The merchant gets this by email and WhatsApp, exactly as written.</p>
              {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
              <button
            type="button"
            onClick={decide}
            disabled={busy || mode === 'approve' && !checked.every(Boolean)}
            className={`mt-4 h-10 w-full rounded-lg text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-50 ${mode === 'approve' ? 'bg-brand-dark hover:bg-brand' : 'bg-red-700 hover:bg-red-800'}`}>

                {busy ? 'Saving…' : mode === 'approve' ? 'Approve store' : 'Reject application'}
              </button>
              <p className="mt-4 border-t border-line pt-3 text-xs text-neutral-600">Your decision is recorded in the audit log with your name.</p>
            </section>
        }
        </div>
      }
    </AdminShell>);

}

/** Suspend an approved store, or reinstate a suspended one. Owners are told; audited. */
function SuspendPanel({ m, onChanged }: {m: Detail;onChanged: (d: Detail) => void;}) {
  const suspended = m.status === 'SUSPENDED';
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = () => {
    if (!suspended && !window.confirm(`Suspend ${m.name}? Its listings leave the shop straight away and the owners are told.`)) return;
    setBusy(true);
    setError('');
    api<Detail>(`/admin/merchants/${m.id}/${suspended ? 'reinstate' : 'suspend'}`, { body: { reason: text.trim() } }).
    then((d) => {onChanged(d);setText('');}).
    catch((e: unknown) => setError(errorMessage(e))).
    finally(() => setBusy(false));
  };
  return (
    <section className="h-fit rounded-2xl border border-line bg-white p-5" aria-labelledby="suspend-heading">
      <h2 id="suspend-heading" className="text-base font-semibold">{suspended ? 'Store suspended' : 'Suspend store'}</h2>
      {suspended ?
      <p className="mt-2 text-sm text-neutral-700">Since {when(m.suspendedAt)}: {m.suspensionReason}</p> :
      <p className="mt-2 text-sm text-neutral-600">Hides all its listings and stops new orders. Orders already paid stay with the store to fulfil. The owners are told why by email, WhatsApp and in the Seller Centre.</p>
      }
      <form className="mt-3" onSubmit={(e) => {e.preventDefault();submit();}}>
        <label htmlFor="suspend-text" className="text-xs font-medium">{suspended ? 'Note to the owners (why it’s reinstated)' : 'Reason (shown to the owners)'}</label>
        <textarea id="suspend-text" required minLength={5} maxLength={300} rows={3} value={text} onChange={(e) => setText(e.target.value)} className="mt-1 w-full rounded-lg border border-line px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20" />
        <button type="submit" disabled={busy || text.trim().length < 5} className={`mt-2 h-10 w-full rounded-lg text-sm font-medium text-white disabled:opacity-50 ${suspended ? 'bg-brand-dark hover:bg-brand' : 'bg-red-700 hover:bg-red-800'}`}>
          {busy ? 'Saving…' : suspended ? 'Reinstate store' : 'Suspend store'}
        </button>
      </form>
      {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
    </section>);

}

function Card({ title, children }: {title: string;children: ReactNode;}) {
  return (
    <section className="rounded-2xl border border-line bg-white p-5">
      <h2 className="text-base font-semibold">{title}</h2>
      <div className="mt-3">{children}</div>
    </section>);

}

function Rows({ rows }: {rows: [string, string | null][];}) {
  return (
    <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[180px_1fr]">
      {rows.map(([k, v]) =>
      <div key={k} className="contents">
          <dt className="text-neutral-500">{k}</dt>
          <dd>{v ?? '—'}</dd>
        </div>
      )}
    </dl>);

}
