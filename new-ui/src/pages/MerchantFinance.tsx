import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { CalendarClockIcon, ChevronDownIcon, DownloadIcon, HourglassIcon, InfoIcon, LandmarkIcon, WalletIcon } from 'lucide-react';
import { PortalSidebar } from '../components/portal/PortalSidebar';
import { PortalHeader } from '../components/portal/PortalHeader';
import { Pill } from '../components/merchant/OrderBadges';
import {
  ledgerCsv,
  ledgerFromApi,
  payoutsFromApi,
  settlementAccount,
  summarise,
  typeLabels,
  type ApiFinance,
  type LedgerEntry,
  type LedgerStatus,
  type LedgerType,
  type Payout } from
'../data/merchantFinance';
import { naira } from '../lib/api';
import { useApi } from '../hooks/useApi';
import { formatNaira } from '../lib/format';
import { formatDateTime, useNow } from '../hooks/useNow';

const periods = [
{ days: 7, label: '7 days' },
{ days: 30, label: '30 days' },
{ days: 90, label: '90 days' }];


const statusMeta: Record<LedgerStatus, [string, 'amber' | 'blue' | 'green' | 'neutral']> = {
  pending: ['Not yet payable', 'amber'],
  ready: ['Scheduled', 'blue'],
  paid_out: ['Paid out', 'green'],
  reversed: ['Reversed', 'neutral']
};

const longDate = new Intl.DateTimeFormat('en-NG', { weekday: 'short', day: 'numeric', month: 'short' });

/** Signed naira with an explicit minus sign for deductions. */
const signed = (n: number) => n < 0 ? `−${formatNaira(-n)}` : formatNaira(n);

export function MerchantFinance() {
  const res = useApi<ApiFinance>('/merchant/finance?days=90');
  const rate = useApi<{ratePercent: number;storeRate: boolean;categories: {category: string;ratePercent: number;}[];}>('/merchant/commission').data;
  const now = useNow(60_000);
  const [days, setDays] = useState(30);
  const [view, setView] = useState<'transactions' | 'payouts'>('transactions');
  const [type, setType] = useState<LedgerType | 'all'>('all');

  const ledger = useMemo(() => res.data ? ledgerFromApi(res.data) : [], [res.data]);
  const payouts = useMemo(() => res.data ? payoutsFromApi(res.data) : [], [res.data]);
  const bal = {
    pending: naira(res.data?.balances.pendingKobo ?? 0),
    ready: naira(res.data?.balances.readyKobo ?? 0)
  };
  const summary = summarise(ledger, now - days * 86_400_000, now);
  const next = payouts.find((p) => p.status === 'scheduled' || p.status === 'sending');

  const shown = ledger.filter((e) => {
    const t = new Date(e.at).getTime();
    return t >= now - days * 86_400_000 && (type === 'all' || e.type === type);
  });

  const download = () => {
    const blob = new Blob([ledgerCsv(shown)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `wakatrade-transactions-last-${days}-days.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex min-h-screen w-full bg-canvas font-sans text-ink">
      <PortalSidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <PortalHeader crumbs={[{ label: 'Finance', icon: WalletIcon }]} />
        <main className="mx-auto w-full max-w-6xl flex-1 p-4 sm:p-6">
          <h1 className="text-2xl font-semibold tracking-tight">Finance</h1>
          <p className="mt-1 text-sm text-neutral-600">Your sales, WakaTrade commission, refunds and payouts. All amounts are in naira.</p>
          {res.error && <p role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{res.error.message}</p>}
          {!res.data && !res.error && <p className="mt-4 text-sm text-neutral-600" aria-busy="true">Loading your ledger…</p>}

          {/* Balances */}
          <div className="mt-6 grid gap-4 md:grid-cols-3">
            <BalanceTile
              icon={<HourglassIcon className="h-4 w-4" aria-hidden="true" />}
              label="Not yet payable"
              amount={bal.pending}
              note="Orders in progress, or delivered less than 3 days ago. Money becomes payable 3 days after delivery, and can still change if an order is cancelled." />

            <BalanceTile
              icon={<CalendarClockIcon className="h-4 w-4" aria-hidden="true" />}
              label="Payable"
              amount={bal.ready}
              highlight
              note={
              next ?
              `A payout of ${formatNaira(next.amount)} ${next.status === 'sending' ? 'is on its way' : 'is waiting for WakaTrade’s approval'} to ${settlementAccount(res.data)}.` :
              `Paid weekly: WakaTrade prepares payouts every Monday and sends them to ${settlementAccount(res.data)} once approved. Payouts start from ₦1,000.`
              } />

            <BalanceTile
              icon={<LandmarkIcon className="h-4 w-4" aria-hidden="true" />}
              label={`Paid out · last ${days} days`}
              amount={summary.paidOut}
              note={`Sent to ${settlementAccount(res.data)}.`} />

          </div>

          {/* Period summary */}
          <section className="mt-6 rounded-2xl border border-line bg-white p-5" aria-labelledby="summary-heading">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 id="summary-heading" className="text-base font-semibold">
                Earnings · last {days} days
              </h2>
              <div className="flex gap-1 rounded-xl border border-line bg-white p-1" role="group" aria-label="Period">
                {periods.map((p) =>
                <button
                  key={p.days}
                  type="button"
                  aria-pressed={days === p.days}
                  onClick={() => setDays(p.days)}
                  className={`h-8 rounded-lg px-3 text-xs font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
                  days === p.days ? 'bg-brand-soft text-brand-dark' : 'text-neutral-600 hover:bg-canvas'}`
                  }>

                    {p.label}
                  </button>
                )}
              </div>
            </div>
            <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-3 lg:grid-cols-5">
              <Figure label="Gross sales" value={formatNaira(summary.gross)} sub={`${summary.orders} ${summary.orders === 1 ? 'order' : 'orders'} · items + delivery`} />
              <Figure label="Commission" value={signed(summary.commission)} sub="Net of commission returned" />
              <Figure label="Refunds" value={signed(summary.refunds)} sub="Rejected or cancelled orders" />
              <Figure label="Adjustments" value={signed(summary.adjustments)} sub="Disputes and corrections" />
              <Figure label="Net earnings" value={signed(summary.net)} strong />
            </dl>
            <p className="mt-5 flex items-start gap-1.5 border-t border-line pt-4 text-xs text-neutral-600">
              <InfoIcon className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                {rate ?
                <>Your commission rate is <strong className="font-medium text-ink">{rate.ratePercent}%</strong>{rate.storeRate ? ' (a rate agreed for your store)' : ''}{rate.categories.length ? `, except ${rate.categories.map((c) => `${c.category} ${c.ratePercent}%`).join(', ')}` : ''}. </> :
                null}
                Commission is charged on item prices after your promotion discount, not on delivery fees. Each order keeps the rate in force when it was placed.
              </span>
            </p>
          </section>

          {/* Activity */}
          <section className="mt-6" aria-label="Activity">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex gap-1 rounded-xl border border-line bg-white p-1" role="group" aria-label="View">
                {(['transactions', 'payouts'] as const).map((v) =>
                <button
                  key={v}
                  type="button"
                  aria-pressed={view === v}
                  onClick={() => setView(v)}
                  className={`h-8 rounded-lg px-3 text-xs font-medium capitalize transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
                  view === v ? 'bg-brand-soft text-brand-dark' : 'text-neutral-600 hover:bg-canvas'}`
                  }>

                    {v}
                  </button>
                )}
              </div>
              {view === 'transactions' &&
              <div className="flex flex-wrap items-center gap-2">
                  <label className="flex items-center gap-2 text-xs text-neutral-600">
                    Type:
                    <span className="relative">
                      <select
                      value={type}
                      onChange={(e) => setType(e.target.value as LedgerType | 'all')}
                      className="h-9 appearance-none rounded-full border border-line bg-white pl-3 pr-8 text-xs font-medium text-ink focus:border-brand focus:outline-none">

                        <option value="all">All types</option>
                        {(Object.keys(typeLabels) as LedgerType[]).map((t) =>
                      <option key={t} value={t}>{typeLabels[t]}</option>
                      )}
                      </select>
                      <ChevronDownIcon className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2" aria-hidden="true" />
                    </span>
                  </label>
                  <button
                  type="button"
                  onClick={download}
                  disabled={shown.length === 0}
                  className="flex h-9 items-center gap-1.5 rounded-full border border-line bg-white px-3 text-xs font-medium hover:bg-canvas disabled:cursor-not-allowed disabled:opacity-50">

                    <DownloadIcon className="h-3.5 w-3.5" aria-hidden="true" />
                    Download CSV
                  </button>
                </div>
              }
            </div>

            <div className="mt-3">
              {view === 'transactions' ? <Transactions entries={shown} /> : <Payouts payouts={payouts} />}
            </div>
          </section>
        </main>
      </div>
    </div>);

}

function BalanceTile({ icon, label, amount, note, highlight }: {icon: ReactNode;label: string;amount: number;note: string;highlight?: boolean;}) {
  return (
    <section className={`rounded-2xl border p-5 ${highlight ? 'border-brand/30 bg-brand-soft/50' : 'border-line bg-white'}`}>
      <h2 className="flex items-center gap-2 text-sm font-medium text-neutral-700">
        {icon}
        {label}
      </h2>
      <p className="mt-2 text-2xl font-semibold tabular-nums">{formatNaira(amount)}</p>
      <p className="mt-1.5 text-xs text-neutral-600">{note}</p>
    </section>);

}

function Figure({ label, value, sub, strong }: {label: string;value: string;sub?: string;strong?: boolean;}) {
  return (
    <div className={strong ? 'col-span-2 rounded-xl bg-canvas p-3 sm:col-span-1' : ''}>
      <dt className="text-xs text-neutral-600">{label}</dt>
      <dd className={`mt-1 tabular-nums ${strong ? 'text-xl font-semibold' : 'text-lg font-semibold'}`}>{value}</dd>
      {sub && <dd className="mt-0.5 text-[11px] text-neutral-600">{sub}</dd>}
    </div>);

}

function RefCell({ e }: {e: LedgerEntry;}) {
  return e.orderId ?
  <Link to={`/merchant/orders/${e.orderId}`} className="font-medium text-brand-dark hover:underline">
      {e.ref}
    </Link> :

  <span className="font-medium">{e.ref}</span>;

}

function Transactions({ entries }: {entries: LedgerEntry[];}) {
  if (entries.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-neutral-300 bg-white px-6 py-12 text-center text-sm text-neutral-600">
        No transactions in this period.
      </div>);

  }
  return (
    <>
      <div className="hidden overflow-x-auto rounded-2xl border border-line bg-white md:block">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-line bg-canvas text-xs text-neutral-600">
            <tr>
              <th scope="col" className="px-4 py-3 font-medium">Date</th>
              <th scope="col" className="px-4 py-3 font-medium">Type</th>
              <th scope="col" className="px-4 py-3 font-medium">Reference</th>
              <th scope="col" className="px-4 py-3 font-medium">Details</th>
              <th scope="col" className="px-4 py-3 font-medium">Status</th>
              <th scope="col" className="px-4 py-3 text-right font-medium">Amount</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {entries.map((e) =>
            <tr key={e.id}>
                <td className="whitespace-nowrap px-4 py-3 text-neutral-700">{formatDateTime(e.at)}</td>
                <td className="whitespace-nowrap px-4 py-3">{typeLabels[e.type]}</td>
                <td className="whitespace-nowrap px-4 py-3"><RefCell e={e} /></td>
                <td className="px-4 py-3 text-neutral-700">{e.description}</td>
                <td className="px-4 py-3"><Pill label={statusMeta[e.status][0]} tone={statusMeta[e.status][1]} /></td>
                <td className={`whitespace-nowrap px-4 py-3 text-right font-medium tabular-nums ${e.amount > 0 ? 'text-brand-dark' : 'text-ink'}`}>
                  {e.amount > 0 ? '+' : ''}
                  {signed(e.amount)}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <ul className="flex flex-col gap-2 md:hidden">
        {entries.map((e) =>
        <li key={e.id} className="rounded-xl border border-line bg-white p-3.5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-medium">{typeLabels[e.type]}</p>
                <p className="mt-0.5 text-xs text-neutral-600">
                  <RefCell e={e} /> · {formatDateTime(e.at)}
                </p>
              </div>
              <p className={`whitespace-nowrap font-semibold tabular-nums ${e.amount > 0 ? 'text-brand-dark' : ''}`}>
                {e.amount > 0 ? '+' : ''}
                {signed(e.amount)}
              </p>
            </div>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-neutral-700">{e.description}</p>
              <Pill label={statusMeta[e.status][0]} tone={statusMeta[e.status][1]} />
            </div>
          </li>
        )}
      </ul>
    </>);

}

function Payouts({ payouts }: {payouts: Payout[];}) {
  return (
    <div className="overflow-x-auto rounded-2xl border border-line bg-white">
      <table className="w-full text-left text-sm">
        <thead className="border-b border-line bg-canvas text-xs text-neutral-600">
          <tr>
            <th scope="col" className="px-4 py-3 font-medium">Payout</th>
            <th scope="col" className="px-4 py-3 font-medium">Date</th>
            <th scope="col" className="hidden px-4 py-3 font-medium sm:table-cell">To</th>
            <th scope="col" className="px-4 py-3 font-medium">Status</th>
            <th scope="col" className="px-4 py-3 text-right font-medium">Amount</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {payouts.map((p) =>
          <tr key={p.id}>
              <td className="whitespace-nowrap px-4 py-3">
                <p className="font-medium">{p.ref}</p>
                <p className="text-xs text-neutral-600">{p.entries} transactions</p>
              </td>
              <td className="whitespace-nowrap px-4 py-3 text-neutral-700">{longDate.format(new Date(p.date))}</td>
              <td className="hidden whitespace-nowrap px-4 py-3 text-neutral-700 sm:table-cell">{p.account}</td>
              <td className="px-4 py-3">
                {p.status === 'paid' ? <Pill label="Paid" tone="green" /> :
                p.status === 'sending' ? <Pill label="Sending" tone="amber" /> :
                p.status === 'scheduled' ? <Pill label="Scheduled" tone="blue" /> :
                <span title="Not sent this time; the money stays in your balance for the next payout."><Pill label="Not sent" tone="neutral" /></span>}
              </td>
              <td className="whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums">{formatNaira(p.amount)}</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>);

}
