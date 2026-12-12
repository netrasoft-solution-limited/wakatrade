import { Link } from 'react-router-dom';
import { useAuth } from '../../state/AuthStore';

/**
 * Seller Centre notice while a store isn't approved: drafts are allowed, but
 * listings can't be submitted for review until WakaTrade approves the store.
 */
export function MerchantStatusBanner() {
  const store = useAuth().user?.merchants[0];
  if (!store || store.status === 'APPROVED') return null;
  const text =
  store.status === 'PENDING_VERIFICATION' ?
  `${store.name} is waiting for WakaTrade’s review, usually within 2 working days. You can prepare listings as drafts now and submit them once approved.` :
  store.status === 'REJECTED' ?
  `${store.name} wasn’t approved. We emailed you the reason — reply to it with what’s missing.` :
  `${store.name} is suspended. Contact WakaTrade support.`;
  return (
    <div role="status" className={`px-4 py-2.5 text-center font-sans text-sm ${store.status === 'PENDING_VERIFICATION' ? 'bg-amber-50 text-amber-950' : 'bg-red-50 text-red-900'}`}>
      {text} <Link to="/sell" className="font-medium underline">Application status</Link>
    </div>);

}
