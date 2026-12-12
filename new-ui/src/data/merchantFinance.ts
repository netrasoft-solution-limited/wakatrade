// Merchant finance view (PRD §8.5, §11.3–11.4). Entries are append-only:
// refunds and corrections appear as new reversing entries, never edits.
import { naira } from '../lib/api';

export type LedgerType = 'sale' | 'commission' | 'refund' | 'commission_reversal' | 'adjustment' | 'payout';

/**
 * pending  – order in progress or still in its return window; not payable yet
 * ready    – order completed; included in the next scheduled payout
 * paid_out – included in a completed payout
 * reversed – order rejected or cancelled; entries net to zero
 */
export type LedgerStatus = 'pending' | 'ready' | 'paid_out' | 'reversed';

export type LedgerEntry = {
  id: string;
  at: string;
  type: LedgerType;
  /** Order or payout reference. */
  ref: string;
  orderId?: string;
  description: string;
  /** Signed whole naira: positive adds to the merchant's earnings. */
  amount: number;
  status: LedgerStatus;
  payoutId?: string;
};

export type Payout = {
  id: string;
  ref: string;
  date: string;
  /** scheduled: waiting for WakaTrade's approval; sending: with the bank; not_sent: held back or failed (the money stays in the balance). */
  status: 'paid' | 'scheduled' | 'sending' | 'not_sent';
  account: string;
  amount: number;
  entries: number;
};

export const typeLabels: Record<LedgerType, string> = {
  sale: 'Sale',
  commission: 'Commission',
  refund: 'Refund',
  commission_reversal: 'Commission returned',
  adjustment: 'Adjustment',
  payout: 'Payout'
};

/** "GTBank ••••••1234" from Settings → Payouts, or a prompt when none is set yet. */
export const settlementAccount = (f?: ApiFinance | null) =>
f?.payoutAccount ? `${f.payoutAccount.bankName} ${f.payoutAccount.accountNumber}` : 'your payout account (add it in Settings)';

/* ---------- From the API (GET /merchant/finance) ---------- */

export type ApiFinance = {
  store: {slug: string;name: string;};
  payoutAccount: {bankName: string;accountNumber: string;accountName: string;} | null;
  balances: {pendingKobo: number;readyKobo: number;paidOutKobo: number;};
  entries: {
    id: string;
    at: string;
    type: 'SALE' | 'COMMISSION' | 'REFUND' | 'COMMISSION_REVERSAL' | 'ADJUSTMENT' | 'PAYOUT';
    ref: string;
    description: string;
    amountKobo: number;
    status: 'PENDING' | 'READY' | 'PAID_OUT' | 'REVERSED';
    payoutRef: string | null;
  }[];
  payouts: {ref: string;amountKobo: number;status: string;scheduledFor: string;paidAt: string | null;entries: number;}[];
};

const isSubOrderRef = (ref: string) => /^WT-\d{6}-[A-Z0-9]+-[A-Z]$/.test(ref);

export const ledgerFromApi = (f: ApiFinance): LedgerEntry[] =>
f.entries.map((e) => ({
  id: e.id,
  at: e.at,
  type: e.type.toLowerCase() as LedgerType,
  ref: e.ref,
  orderId: isSubOrderRef(e.ref) ? e.ref : undefined,
  description: e.description,
  amount: naira(e.amountKobo),
  status: e.status.toLowerCase() as LedgerStatus,
  payoutId: e.payoutRef ?? undefined
}));

export const payoutsFromApi = (f: ApiFinance): Payout[] =>
f.payouts.map((p) => ({
  id: p.ref,
  ref: p.ref,
  date: p.paidAt ?? p.scheduledFor,
  status: p.status === 'PAID' ? 'paid' : p.status === 'PROCESSING' ? 'sending' : p.status === 'SCHEDULED' ? 'scheduled' : 'not_sent',
  account: settlementAccount(f),
  amount: naira(p.amountKobo),
  entries: p.entries
}));

const sumWhere = (entries: LedgerEntry[], pred: (e: LedgerEntry) => boolean) =>
entries.filter(pred).reduce((s, e) => s + e.amount, 0);

export type Balances = {pending: number;ready: number;};

export const balances = (ledger: LedgerEntry[]): Balances => ({
  pending: sumWhere(ledger, (e) => e.status === 'pending'),
  ready: sumWhere(ledger, (e) => e.status === 'ready')
});

export type PeriodSummary = {
  gross: number;
  commission: number;
  refunds: number;
  adjustments: number;
  net: number;
  paidOut: number;
  orders: number;
};

export function summarise(ledger: LedgerEntry[], from: number, to: number): PeriodSummary {
  const inRange = ledger.filter((e) => {
    const t = new Date(e.at).getTime();
    return t >= from && t <= to;
  });
  const gross = sumWhere(inRange, (e) => e.type === 'sale');
  const commission = sumWhere(inRange, (e) => e.type === 'commission' || e.type === 'commission_reversal');
  const refunds = sumWhere(inRange, (e) => e.type === 'refund');
  const adjustments = sumWhere(inRange, (e) => e.type === 'adjustment');
  return {
    gross,
    commission,
    refunds,
    adjustments,
    net: gross + commission + refunds + adjustments,
    // `|| 0` avoids showing "-₦0".
    paidOut: -sumWhere(inRange, (e) => e.type === 'payout' && e.status !== 'reversed') || 0,
    orders: inRange.filter((e) => e.type === 'sale').length
  };
}

/** RFC 4180 CSV of the given entries. */
export function ledgerCsv(entries: LedgerEntry[]): string {
  const esc = (v: string | number) => {
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const statusText: Record<LedgerStatus, string> = { pending: 'Not yet payable', ready: 'Scheduled for payout', paid_out: 'Paid out', reversed: 'Reversed' };
  const rows = entries.map((e) => [e.at, typeLabels[e.type], e.ref, e.description, e.amount, statusText[e.status]].map(esc).join(','));
  return ['Date,Type,Reference,Description,Amount (NGN),Status', ...rows].join('\r\n');
}
