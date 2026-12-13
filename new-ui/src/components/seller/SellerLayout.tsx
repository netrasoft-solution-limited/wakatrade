import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { PlusIcon } from 'lucide-react';
import { CONTACT_EMAIL } from '../../data/company';
import { useAuth } from '../../state/AuthStore';

/**
 * Pages for sellers (landing, sign-up): the Seller Centre look (teal, Inter),
 * separate from the shopper storefront.
 */
export function SellerLayout({ children, cta = true }: {children: ReactNode;cta?: boolean;}) {
  const auth = useAuth();
  const isSeller = !!auth.user?.merchants.length;
  return (
    <div className="flex min-h-screen flex-col bg-white font-sans text-ink">
      <header className="sticky top-0 z-30 border-b border-line bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
          <Link to="/sell" className="flex items-center gap-2.5" aria-label="WakaTrade for sellers">
            <span className="flex h-9 w-9 items-center justify-center rounded-full border-[3px] border-brand-dark">
              <PlusIcon className="h-4 w-4 stroke-[3] text-brand" aria-hidden="true" />
            </span>
            <span className="leading-tight">
              <span className="block text-base font-semibold">WakaTrade</span>
              <span className="block text-[11px] font-medium uppercase tracking-wider text-brand-dark">for sellers</span>
            </span>
          </Link>
          <nav aria-label="Seller" className="flex items-center gap-2 sm:gap-4">
            <Link to="/" className="hidden text-sm text-neutral-600 hover:text-ink sm:inline">Shop on WakaTrade</Link>
            {isSeller ?
            <Link to="/merchant/overview" className="inline-flex h-9 items-center rounded-lg bg-brand-dark px-4 text-sm font-medium text-white hover:bg-brand">Go to Seller Centre</Link> :
            <>
                <Link to="/staff/login?next=/merchant/overview" className="text-sm font-medium text-ink hover:text-brand-dark">Sign in</Link>
                {cta && <Link to="/sell/start" className="inline-flex h-9 items-center rounded-lg bg-brand-dark px-4 text-sm font-medium text-white hover:bg-brand">Get started</Link>}
              </>
            }
          </nav>
        </div>
      </header>
      <main className="flex-1">{children}</main>
      <footer className="border-t border-line bg-canvas">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-6 text-xs text-neutral-500 sm:px-6">
          <p>© 2026 WakaTrade · NetraSoft Solutions Limited</p>
          <nav aria-label="Footer" className="flex flex-wrap gap-x-4 gap-y-2">
            <Link to="/" className="hover:text-ink hover:underline">Shop</Link>
            <Link to="/terms" className="hover:text-ink hover:underline">Terms of use</Link>
            <Link to="/privacy" className="hover:text-ink hover:underline">Privacy policy</Link>
            <a href={`mailto:${CONTACT_EMAIL}`} className="hover:text-ink hover:underline">Contact us</a>
          </nav>
        </div>
      </footer>
    </div>);

}
