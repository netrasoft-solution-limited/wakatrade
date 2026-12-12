import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { StoreHeader } from './StoreHeader';
import { CONTACT_EMAIL } from '../../data/company';

export function StoreLayout({ children }: {children: ReactNode;}) {
  return (
    <div className="flex min-h-screen w-full flex-col bg-white font-jost text-market-ink">
      <StoreHeader />
      <main className="flex-1">{children}</main>
      <footer className="border-t border-neutral-100">
        <div className="mx-auto flex max-w-[1240px] flex-wrap items-center justify-between gap-3 px-5 py-6 text-xs text-neutral-500">
          <p>© 2026 WakaTrade. All rights reserved.</p>
          <nav aria-label="Footer" className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Link to="/sell" className="font-medium text-market-ink underline">Sell on WakaTrade</Link>
            <Link to="/terms" className="hover:text-market-ink hover:underline">Terms of use</Link>
            <Link to="/privacy" className="hover:text-market-ink hover:underline">Privacy policy</Link>
            <a href={`mailto:${CONTACT_EMAIL}`} className="hover:text-market-ink hover:underline">Contact us</a>
          </nav>
        </div>
      </footer>
    </div>);

}
