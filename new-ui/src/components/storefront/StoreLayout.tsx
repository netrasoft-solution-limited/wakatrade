import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { StoreHeader } from './StoreHeader';

export function StoreLayout({ children }: {children: ReactNode;}) {
  return (
    <div className="flex min-h-screen w-full flex-col bg-white font-jost text-market-ink">
      <StoreHeader />
      <main className="flex-1">{children}</main>
      <footer className="border-t border-neutral-100">
        <div className="mx-auto flex max-w-[1240px] flex-wrap items-center justify-between gap-3 px-5 py-6 text-xs text-neutral-500">
          <p>© 2026 WakaTrade. All rights reserved.</p>
          <p>
            Shop on WhatsApp or the web · Verified merchants ·{' '}
            <Link to="/sell" className="font-medium text-market-ink underline">Sell on WakaTrade</Link>
          </p>
        </div>
      </footer>
    </div>);

}
