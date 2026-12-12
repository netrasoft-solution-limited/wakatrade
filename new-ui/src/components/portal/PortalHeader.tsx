import { useEffect, useRef } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { MessagesLink, NotificationBell } from './NotificationBell';
import { BellIcon, GlobeIcon, ChevronDownIcon, ChevronRightIcon, MailIcon, PackageIcon, SearchIcon, ShoppingBagIcon, type LucideIcon } from 'lucide-react';

export type Crumb = {label: string;to?: string;icon?: LucideIcon;};

type PortalHeaderProps = {
  /** Omit onQueryChange to hide the search box. */
  query?: string;
  onQueryChange?: (value: string) => void;
  searchPlaceholder?: string;
  /** Trail after the root crumb; the last item is the current page. */
  crumbs?: Crumb[];
  /** Omit to hide the cart button (merchant and admin screens). */
  cartCount?: number;
  /** First crumb; defaults to the Seller Centre. */
  root?: {label: string;to: string;};
};

export function PortalHeader({
  query = '',
  onQueryChange,
  searchPlaceholder = 'Search Products...',
  crumbs = [{ label: 'Products', icon: PackageIcon }],
  cartCount,
  root = { label: 'WakaTrade Seller Centre', to: '/merchant/overview' }
}: PortalHeaderProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const inSellerCentre = useLocation().pathname.startsWith('/merchant');
  const hasSearch = onQueryChange !== undefined;

  useEffect(() => {
    if (!hasSearch) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hasSearch]);

  return (
    <header className="sticky top-0 z-20 flex h-[76px] items-center gap-4 border-b border-line bg-white/95 px-6 backdrop-blur">
      <nav aria-label="Breadcrumb" className={`${hasSearch ? 'hidden lg:flex' : 'flex'} min-w-0 shrink-0 items-center gap-2 text-sm`}>
        <Link to={root.to} className="hidden text-muted hover:text-ink sm:inline">
          {root.label}
        </Link>
        {crumbs.map((c, i) => {
          const last = i === crumbs.length - 1;
          const Icon = c.icon;
          return (
            <span key={c.label} className="flex min-w-0 items-center gap-2">
              <ChevronRightIcon className="hidden h-3.5 w-3.5 shrink-0 text-muted sm:block" aria-hidden="true" />
              {last ?
              <span className="flex items-center gap-1.5 truncate font-semibold text-ink" aria-current="page">
                  {Icon && <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />}
                  {c.label}
                </span> :
              c.to ?
              <Link to={c.to} className="flex items-center gap-1.5 text-muted hover:text-ink">
                  {Icon && <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />}
                  {c.label}
                </Link> :

              <span className="text-muted">{c.label}</span>
              }
            </span>);

        })}
      </nav>

      {hasSearch ?
      <div className="mx-auto w-full max-w-lg">
          <label className="relative flex items-center">
            <span className="sr-only">Search products</span>
            <SearchIcon className="pointer-events-none absolute left-3.5 h-4 w-4 text-muted" aria-hidden="true" />
            <input
            ref={inputRef}
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder={searchPlaceholder}
            className="h-11 w-full rounded-xl border border-line bg-canvas pl-10 pr-16 text-sm text-ink placeholder:text-muted focus:border-brand focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand/20" />

            <kbd className="pointer-events-none absolute right-3.5 hidden text-xs text-muted sm:block">⌘ + F</kbd>
          </label>
        </div> :

      <div className="flex-1" />
      }

      <div className="flex shrink-0 items-center gap-2">
        <button type="button" className="hidden items-center gap-1 rounded-lg px-2 py-2 text-sm font-medium text-ink hover:bg-canvas sm:flex">
          <GlobeIcon className="h-4 w-4 text-muted" aria-hidden="true" />
          EN
          <ChevronDownIcon className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
        </button>
        {/* Live notifications in Seller Centre; the admin portal has none yet (no fake dot). */}
        {inSellerCentre ?
        <NotificationBell /> :
        <HeaderIconButton label="Notifications">
            <BellIcon className="h-4 w-4" />
          </HeaderIconButton>
        }
        {inSellerCentre ?
        <MessagesLink /> :
        <HeaderIconButton label="Messages">
            <MailIcon className="h-4 w-4" />
          </HeaderIconButton>
        }
        {cartCount !== undefined &&
        <HeaderIconButton label={`Cart, ${cartCount} items`} count={cartCount}>
            <ShoppingBagIcon className="h-4 w-4" />
          </HeaderIconButton>
        }
      </div>
    </header>);

}

type HeaderIconButtonProps = {label: string;children: React.ReactNode;dot?: boolean;count?: number;};

function HeaderIconButton({ label, children, dot, count }: HeaderIconButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      className="relative flex h-10 w-10 items-center justify-center rounded-xl border border-line text-ink transition-colors duration-150 hover:bg-canvas focus:outline-none focus-visible:ring-2 focus-visible:ring-brand">

      {children}
      {dot && <span className="absolute right-2.5 top-2.5 h-1.5 w-1.5 rounded-full bg-red-500" aria-hidden="true" />}
      {count ?
      <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-brand px-1 text-[10px] font-semibold text-white">
          {count}
        </span> :
      null}
    </button>);

}
