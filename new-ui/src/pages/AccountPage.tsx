import { Link } from 'react-router-dom';
import { ChevronRightIcon, PackageIcon } from 'lucide-react';
import { isPaid, type ApiOrder } from '../data/customerOrders';
import { CustomerSignIn } from '../components/storefront/CustomerSignIn';
import { StoreLayout } from '../components/storefront/StoreLayout';
import { formatDateTime } from '../hooks/useNow';
import { useApi } from '../hooks/useApi';
import { naira } from '../lib/api';
import { formatNaira } from '../lib/format';
import { useAuth } from '../state/AuthStore';

const statusLabel = (o: ApiOrder) =>
o.paymentStatus === 'AWAITING_PAYMENT' ?
'Waiting for payment' :
o.paymentStatus === 'PAYMENT_FAILED' ?
'Not paid' :
o.paymentStatus === 'REFUNDED' ?
'Refunded' :
o.paymentStatus === 'LATE_PAYMENT_REVIEW' ?
'Being refunded' :
o.subOrders.every((s) => s.fulfilmentStatus === 'DELIVERED' || s.fulfilmentStatus === 'COMPLETED') ?
'Delivered' :
isPaid(o.paymentStatus) ?
'In progress' :
o.paymentStatus;

/** The customer's orders, or sign-in (PRD §6.2, §6.6). */
export function AccountPage() {
  const auth = useAuth();
  const isCustomer = auth.hasRole('CUSTOMER');
  const orders = useApi<ApiOrder[]>(isCustomer ? '/orders' : null);
  const help = useApi<{ref: string;subject: string;status: string;}[]>(isCustomer ? '/support/cases' : null);

  return (
    <StoreLayout>
      <div className="mx-auto max-w-[760px] px-5 py-8">
        {auth.user === undefined ?
        <p className="py-16 text-center text-sm text-neutral-600">Loading…</p> :
        !auth.user ?
        <div className="mx-auto max-w-md rounded border border-neutral-200 p-6">
            <h1 className="text-2xl font-medium">Sign in</h1>
            <div className="mt-4">
              <CustomerSignIn intro="Sign in with your email to see your orders. We’ll send you a code; no password needed." />
            </div>
            <p className="mt-6 border-t border-neutral-100 pt-4 text-sm text-neutral-600">
              Selling on WakaTrade? <Link to="/staff/login" className="font-medium underline">Sign in to Seller Centre</Link> · <Link to="/sell" className="font-medium underline">Start selling</Link>
            </p>
          </div> :

        <>
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h1 className="text-3xl font-medium">Your orders</h1>
                <p className="mt-1 text-sm text-neutral-600">Signed in as {auth.user.email ?? auth.user.phone}</p>
              </div>
              <button type="button" onClick={() => void auth.logout()} className="h-10 rounded-sm border border-neutral-300 px-4 text-sm font-medium hover:bg-neutral-50">
                Sign out
              </button>
            </div>
            {!isCustomer ?
          <p className="mt-6 rounded-sm bg-market-paper px-4 py-3 text-sm">
                This is a staff account. Go to the{' '}
                {auth.hasRole('ADMIN') ? <Link to="/admin" className="font-medium underline">admin portal</Link> : <Link to="/merchant" className="font-medium underline">Seller Centre</Link>}.
              </p> :
          !orders.data ?
          <p className="mt-6 text-sm text-neutral-600">{orders.error?.message ?? 'Loading your orders…'}</p> :
          orders.data.length === 0 ?
          <div className="mt-8 flex flex-col items-center rounded bg-market-paper px-6 py-16 text-center">
                <PackageIcon className="h-10 w-10 text-neutral-500" aria-hidden="true" />
                <p className="mt-4 font-medium">No orders yet</p>
                <Link to="/search" className="mt-5 inline-flex h-10 items-center rounded-sm bg-market-amber px-5 text-sm font-medium hover:bg-market-amberDark">
                  Start shopping
                </Link>
              </div> :

          <ul className="mt-6 divide-y divide-neutral-100 rounded border border-neutral-200">
                {orders.data.map((o) =>
            <li key={o.ref}>
                    <Link to={`/orders/${o.ref}`} className="flex items-center gap-4 px-4 py-4 hover:bg-market-paper">
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium">{o.ref}</span>
                        <span className="block text-sm text-neutral-600">
                          {formatDateTime(o.createdAt)} · {o.subOrders.map((s) => s.store.name).join(', ')}
                        </span>
                      </span>
                      <span className="text-right text-sm">
                        <span className="block font-semibold tabular-nums">{formatNaira(naira(o.totals.grandTotalKobo))}</span>
                        <span className="block text-neutral-600">{statusLabel(o)}</span>
                      </span>
                      <ChevronRightIcon className="h-4 w-4 text-neutral-400" aria-hidden="true" />
                    </Link>
                  </li>
            )}
              </ul>
          }
            {isCustomer && help.data && help.data.length > 0 &&
          <section className="mt-10" aria-labelledby="help-heading">
                <h2 id="help-heading" className="text-xl font-medium">Your help requests</h2>
                <ul className="mt-3 divide-y divide-neutral-100 rounded border border-neutral-200">
                  {help.data.map((c) =>
              <li key={c.ref}>
                      <Link to={`/help/${c.ref}`} className="flex items-center gap-4 px-4 py-3 hover:bg-market-paper">
                        <span className="min-w-0 flex-1 text-sm">
                          <span className="block font-medium">{c.subject}</span>
                          <span className="block text-neutral-500">{c.ref}</span>
                        </span>
                        <span className="text-sm text-neutral-600">{c.status === 'RESOLVED' ? 'Resolved' : c.status === 'ANSWERED' ? 'WakaTrade replied' : 'Open'}</span>
                        <ChevronRightIcon className="h-4 w-4 text-neutral-400" aria-hidden="true" />
                      </Link>
                    </li>
              )}
                </ul>
              </section>
          }
          </>
        }
      </div>
    </StoreLayout>);

}
