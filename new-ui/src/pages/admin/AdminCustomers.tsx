import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { UserIcon } from 'lucide-react';
import { AdminShell } from '../../components/admin/AdminShell';
import { Pill } from '../../components/merchant/OrderBadges';
import { useApi } from '../../hooks/useApi';
import { api, errorMessage } from '../../lib/api';
import { formatPhone } from '../../lib/format';
import { money, when, words } from './AdminOrders';

type Row = {id: string;name: string;phone: string | null;email: string | null;joinedAt: string;orders: number;blockedAt: string | null;blockedReason: string | null;};
type Detail = Omit<Row, 'orders'> & {
  roles: string[];
  paidOrders: number;
  spentKobo: number;
  orders: {ref: string;createdAt: string;paymentStatus: string;grandTotalKobo: number;}[];
};

/** Admin → Customers: look people up and restrict accounts used for fraud or abuse. */
export function AdminCustomers() {
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [blockedOnly, setBlockedOnly] = useState(false);
  const params = new URLSearchParams();
  if (search) params.set('q', search);
  if (blockedOnly) params.set('show', 'blocked');
  const res = useApi<Row[]>(`/admin/customers?${params.toString()}`);

  return (
    <AdminShell crumbs={[{ label: 'Customers', icon: UserIcon }]}>
      <h1 className="text-2xl font-semibold tracking-tight">Customers</h1>
      <p className="mt-1 text-sm text-neutral-600">Search by name, phone or email. Showing the 50 newest matches.</p>
      <form className="mt-5 flex flex-wrap gap-2" onSubmit={(e) => {e.preventDefault();setSearch(q.trim());}}>
        <label htmlFor="cust-q" className="sr-only">Search customers</label>
        <input id="cust-q" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, 0803… or email" className="h-10 min-w-0 flex-1 rounded-lg border border-line bg-white px-3 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20" />
        <button type="submit" className="h-10 rounded-lg border border-line bg-white px-4 text-sm font-medium hover:bg-canvas">Search</button>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={blockedOnly} onChange={(e) => setBlockedOnly(e.target.checked)} /> Blocked only</label>
      </form>
      <div className="mt-4">
        {res.error ?
        <p role="alert" className="rounded-2xl border border-red-200 bg-red-50 px-6 py-6 text-sm text-red-800">{res.error.message}</p> :
        !res.data ?
        <p className="rounded-2xl border border-line bg-white px-6 py-16 text-center text-sm text-neutral-600" aria-busy="true">Loading…</p> :
        res.data.length === 0 ?
        <p className="rounded-2xl border border-dashed border-neutral-300 bg-white px-6 py-16 text-center text-sm text-neutral-600">No customers match.</p> :

        <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-white">
            {res.data.map((c) =>
          <li key={c.id}>
                <Link to={`/admin/customers/${c.id}`} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 hover:bg-canvas/60">
                  <span className="min-w-0">
                    <span className="block text-sm font-medium">{c.name}</span>
                    <span className="block text-xs text-neutral-500">{[c.phone && formatPhone(c.phone), c.email].filter(Boolean).join(' · ')} · joined {when(c.joinedAt)}</span>
                  </span>
                  <span className="flex items-center gap-3 text-xs text-neutral-500">
                    {c.blockedAt && <Pill label="Blocked" tone="red" />}
                    {c.orders} {c.orders === 1 ? 'order' : 'orders'}
                  </span>
                </Link>
              </li>
          )}
          </ul>
        }
      </div>
    </AdminShell>);

}

/** Admin → Customers → one person: their orders, and block or unblock. */
export function AdminCustomer() {
  const { id = '' } = useParams();
  const res = useApi<Detail>(`/admin/customers/${encodeURIComponent(id)}`);
  const [c, setC] = useState<Detail>();
  const d = c ?? res.data;
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const staff = d?.roles.some((r) => r === 'ADMIN' || r === 'SUPPORT');

  const act = (action: 'block' | 'unblock') => {
    setBusy(true);
    setError('');
    api<Detail>(`/admin/customers/${id}/${action}`, { body: { reason: reason.trim() } }).
    then((r) => {setC(r);setReason('');}).
    catch((e: unknown) => setError(errorMessage(e))).
    finally(() => setBusy(false));
  };

  return (
    <AdminShell crumbs={[{ label: 'Customers', icon: UserIcon, to: '/admin/customers' }, { label: d?.name ?? 'Customer' }]}>
      <Link to="/admin/customers" className="text-sm text-neutral-600 hover:text-ink">← All customers</Link>
      {res.error ?
      <p role="alert" className="mt-4 rounded-2xl border border-red-200 bg-red-50 px-6 py-6 text-sm text-red-800">{res.error.message}</p> :
      !d ?
      <p className="mt-4 rounded-2xl border border-line bg-white px-6 py-16 text-center text-sm text-neutral-600" aria-busy="true">Loading…</p> :

      <div className="mt-4 grid gap-6 lg:grid-cols-[1fr_340px]">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-2xl font-semibold tracking-tight">{d.name}</h1>
              {d.blockedAt && <Pill label="Blocked" tone="red" />}
            </div>
            <p className="mt-1 text-sm text-neutral-600">{[d.phone && formatPhone(d.phone), d.email].filter(Boolean).join(' · ')} · joined {when(d.joinedAt)}</p>
            <p className="mt-1 text-sm text-neutral-600">{d.paidOrders} paid {d.paidOrders === 1 ? 'order' : 'orders'} · {money(d.spentKobo)} spent</p>

            <h2 className="mt-6 text-sm font-semibold">Recent orders</h2>
            {d.orders.length === 0 ? <p className="mt-2 text-sm text-neutral-600">No orders.</p> :
          <ul className="mt-2 divide-y divide-line overflow-hidden rounded-2xl border border-line bg-white">
                {d.orders.map((o) =>
            <li key={o.ref}>
                    <Link to={`/admin/orders/${o.ref}`} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm hover:bg-canvas/60">
                      <span><span className="font-mono">{o.ref}</span> <span className="text-xs text-neutral-500">· {when(o.createdAt)} · {words(o.paymentStatus)}</span></span>
                      <span className="tabular-nums">{money(o.grandTotalKobo)}</span>
                    </Link>
                  </li>
            )}
              </ul>
          }
          </div>

          <section className="h-fit rounded-2xl border border-line bg-white p-4" aria-labelledby="restrict-heading">
            <h2 id="restrict-heading" className="text-sm font-semibold">{d.blockedAt ? 'Account blocked' : 'Restrict this account'}</h2>
            {staff ?
          <p className="mt-2 text-sm text-neutral-600">This is a WakaTrade staff account; manage it from Team.</p> :
          d.blockedAt ?
          <>
                <p className="mt-2 text-sm text-neutral-700">Since {when(d.blockedAt)}: {d.blockedReason}</p>
                <p className="mt-1 text-xs text-neutral-500">They can’t sign in, order, or shop on WhatsApp.</p>
              </> :

          <p className="mt-2 text-sm text-neutral-600">Blocking signs them out everywhere and stops sign-in, ordering and WhatsApp shopping. Their past orders stay as they are.</p>
          }
            {!staff &&
          <form className="mt-3" onSubmit={(e) => {
            e.preventDefault();
            if (!d.blockedAt && !window.confirm(`Block ${d.name}? They’ll be signed out straight away.`)) return;
            act(d.blockedAt ? 'unblock' : 'block');
          }}>
                <label htmlFor="block-reason" className="text-xs font-medium">{d.blockedAt ? 'Why unblock? (kept on record)' : 'Reason (kept on record)'}</label>
                <input id="block-reason" required minLength={5} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-line px-3 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20" />
                <button type="submit" disabled={busy || reason.trim().length < 5} className={`mt-2 h-9 w-full rounded-lg text-sm font-medium text-white disabled:opacity-50 ${d.blockedAt ? 'bg-brand-dark hover:bg-brand' : 'bg-red-700 hover:bg-red-800'}`}>
                  {busy ? 'Saving…' : d.blockedAt ? 'Unblock account' : 'Block account'}
                </button>
              </form>
          }
            {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
          </section>
        </div>
      }
    </AdminShell>);

}
