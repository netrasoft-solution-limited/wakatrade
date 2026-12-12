import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronDownIcon, MenuIcon, MessageCircleIcon, SearchIcon, ShoppingBasketIcon, ShoppingCartIcon, UserIcon } from 'lucide-react';
import { storefrontCategories } from '../../data/catalogue';
import { useSite } from '../../hooks/useSite';
import { useAuth } from '../../state/AuthStore';
import { useCart } from '../../state/CartStore';

export const categoryPath = (c: string) => `/search?category=${encodeURIComponent(c)}`;

export function StoreHeader() {
  const site = useSite();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const cart = useCart();
  const auth = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const [q, setQ] = useState(params.get('q') ?? '');
  const [category, setCategory] = useState(params.get('category') ?? '');
  const menuRef = useRef<HTMLDivElement>(null);

  // Keep the search box in step with the URL (e.g. back/forward).
  useEffect(() => {
    setQ(params.get('q') ?? '');
    setCategory(params.get('category') ?? '');
  }, [params]);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setMenuOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [menuOpen]);

  return (
    <header className="bg-white">
      <div className="mx-auto flex max-w-[1240px] flex-wrap items-center gap-x-8 gap-y-4 px-5 py-6 lg:flex-nowrap">
        <Link to="/" className="flex shrink-0 items-center gap-2.5">
          <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-market-amber text-market-ink">
            <ShoppingBasketIcon className="h-6 w-6" aria-hidden="true" />
          </span>
          <span className="leading-none">
            <span className="block text-2xl font-semibold text-market-ink">WakaTrade</span>
            <span className="mt-1 block text-[10px] tracking-[0.2em] text-neutral-500">MARKETPLACE</span>
          </span>
        </Link>

        <form
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            const sp = new URLSearchParams();
            if (q.trim()) sp.set('q', q.trim());
            if (category) sp.set('category', category);
            navigate(`/search?${sp.toString()}`);
          }}
          className="order-last flex h-11 w-full items-center rounded bg-market-paper lg:order-none lg:max-w-[520px]">

          <label className="relative hidden h-full shrink-0 items-center sm:flex">
            <span className="sr-only">Category</span>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="h-full appearance-none bg-transparent pl-4 pr-8 text-[11px] font-semibold uppercase text-market-ink focus:outline-none">

              <option value="">All Categories</option>
              {storefrontCategories.map((c) =>
              <option key={c} value={c}>{c}</option>
              )}
            </select>
            <ChevronDownIcon className="pointer-events-none absolute right-2 h-3.5 w-3.5 text-neutral-500" aria-hidden="true" />
          </label>
          <span className="hidden h-5 w-px bg-neutral-300 sm:block" aria-hidden="true" />
          <label className="flex-1">
            <span className="sr-only">Search products</span>
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="I'm searching for..."
              className="h-11 w-full bg-transparent px-4 text-sm text-market-ink placeholder:text-neutral-500 focus:outline-none" />

          </label>
          <button type="submit" aria-label="Search" className="px-4 text-market-ink">
            <SearchIcon className="h-4 w-4" />
          </button>
        </form>

        {site &&
        <a href={site.whatsappUrl} target="_blank" rel="noopener noreferrer" className="ml-auto hidden text-right xl:block">
            <span className="block text-lg font-semibold text-market-ink">Shop on WhatsApp</span>
            <span className="block text-xs text-neutral-500">Chat to browse, order and track</span>
          </a>
        }

        <div className="ml-auto flex items-center gap-5 lg:ml-0">
          {site &&
          <a href={site.whatsappUrl} target="_blank" rel="noopener noreferrer" aria-label="Shop on WhatsApp" className="flex items-center gap-1.5 text-sm font-medium text-[#128C4B] xl:hidden">
              <MessageCircleIcon className="h-5 w-5" aria-hidden="true" />
              <span className="hidden sm:inline">WhatsApp</span>
            </a>
          }
          <Link to="/account" aria-label={auth.user ? 'Your account and orders' : 'Sign in'} className="flex items-center gap-2 text-sm text-market-ink">
            <UserIcon className="h-5 w-5" aria-hidden="true" />
            <span className="hidden sm:inline">{auth.user ? 'Account' : 'Sign in'}</span>
          </Link>
          <Link to="/cart" className="flex items-center gap-3 text-left text-market-ink" aria-label={`Cart, ${cart.count} ${cart.count === 1 ? 'item' : 'items'}`}>
            <span className="relative">
              <ShoppingCartIcon className="h-5 w-5" aria-hidden="true" />
              {cart.count > 0 &&
              <span className="absolute -right-2 -top-2 flex h-4 min-w-4 items-center justify-center rounded-sm bg-market-amber px-1 text-[10px] font-semibold text-market-ink">
                  {cart.count}
                </span>
              }
            </span>
            <span className="hidden text-sm font-semibold sm:block">Cart</span>
          </Link>
        </div>
      </div>

      <div className="border-y border-neutral-100">
        <div className="mx-auto flex max-w-[1240px] items-center gap-6 px-5 py-2">
          <div className="relative shrink-0" ref={menuRef}>
            <button
              type="button"
              onClick={() => setMenuOpen((o) => !o)}
              aria-expanded={menuOpen}
              className="flex h-10 items-center gap-3 rounded-sm bg-market-amber px-4 text-xs font-semibold uppercase text-market-ink transition-colors duration-150 hover:bg-market-amberDark">

              <MenuIcon className="h-4 w-4" aria-hidden="true" />
              Shop by Category
            </button>
            <AnimatePresence>
              {menuOpen &&
              <motion.ul
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }}
                className="absolute left-0 top-12 z-30 w-60 rounded-md border border-neutral-100 bg-white py-2 shadow-lg">

                  {storefrontCategories.map((c) =>
                <li key={c}>
                      <Link to={categoryPath(c)} onClick={() => setMenuOpen(false)} className="block px-4 py-2 text-sm text-market-ink hover:bg-market-paper">
                        {c}
                      </Link>
                    </li>
                )}
                </motion.ul>
              }
            </AnimatePresence>
          </div>

          <nav aria-label="Popular categories" className="no-scrollbar flex flex-1 items-center gap-7 overflow-x-auto">
            {storefrontCategories.slice(0, 6).map((c) =>
            <Link
              key={c}
              to={categoryPath(c)}
              className="shrink-0 whitespace-nowrap text-[13px] font-medium text-market-ink hover:text-market-amberDark">

                {c}
              </Link>
            )}
          </nav>
        </div>
      </div>
    </header>);

}
