import { useEffect, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  LogOutIcon,
  MenuIcon,
  XIcon,
  BanknoteIcon,
  BarChart3Icon,
  BellIcon,
  CreditCardIcon,
  FactoryIcon,
  InfoIcon,
  LifeBuoyIcon,
  MessageSquareIcon,
  PackageIcon,
  PercentIcon,
  PlusIcon,
  RotateCcwIcon,
  ScaleIcon,
  ScrollTextIcon,
  SettingsIcon,
  ShieldCheckIcon,
  ShoppingBagIcon,
  StarIcon,
  StoreIcon,
  TagIcon,
  TruckIcon,
  UserIcon,
  UsersIcon,
  WalletIcon,
  type LucideIcon } from
'lucide-react';
import { useAuth } from '../../state/AuthStore';

type NavItem = {
  label: string;
  icon: LucideIcon;
  /** Route for screens that exist; others are placeholders. */
  to?: string;
  /** Small count shown on the icon, e.g. items awaiting action. */
  badge?: number;
};

const merchantPrimary: NavItem[] = [
{ label: 'Store overview', icon: FactoryIcon, to: '/merchant/overview' },
{ label: 'Products', icon: PackageIcon, to: '/merchant/products' },
{ label: 'Orders', icon: ShoppingBagIcon, to: '/merchant/orders' },
{ label: 'Customers', icon: UsersIcon, to: '/merchant/customers' },
{ label: 'Shipments', icon: TruckIcon, to: '/merchant/shipments' },
{ label: 'Finance', icon: WalletIcon, to: '/merchant/finance' }];


const merchantSecondary: NavItem[] = [
{ label: 'Messages', icon: MessageSquareIcon, to: '/merchant/messages' },
{ label: 'Notifications', icon: BellIcon, to: '/merchant/notifications' },
{ label: 'Analytics', icon: BarChart3Icon, to: '/merchant/analytics' },
{ label: 'Reviews', icon: StarIcon, to: '/merchant/reviews' },
{ label: 'Promotions', icon: TagIcon, to: '/merchant/promotions' }];


const adminPrimary: NavItem[] = [
{ label: 'Moderation', icon: ShieldCheckIcon, to: '/admin/moderation' },
{ label: 'Merchants', icon: StoreIcon, to: '/admin/merchants' },
{ label: 'Reviews', icon: StarIcon, to: '/admin/reviews' },
{ label: 'Support', icon: LifeBuoyIcon, to: '/admin/support' },
{ label: 'WhatsApp chats', icon: MessageSquareIcon, to: '/admin/chats' },
{ label: 'Refunds', icon: RotateCcwIcon, to: '/admin/refunds' },
{ label: 'Payouts', icon: BanknoteIcon, to: '/admin/payouts' },
{ label: 'Orders', icon: ShoppingBagIcon, to: '/admin/orders' },
{ label: 'Payments', icon: CreditCardIcon, to: '/admin/payments' },
{ label: 'Customers', icon: UserIcon, to: '/admin/customers' },
{ label: 'Disputes', icon: ScaleIcon }];


const adminSecondary: NavItem[] = [
{ label: 'Commission', icon: PercentIcon, to: '/admin/commission' },
{ label: 'Team', icon: UsersIcon, to: '/admin/team' },
{ label: 'Audit log', icon: ScrollTextIcon, to: '/admin/audit' }];

/** What support agents see: the support pages only. */
const supportOnly = new Set(['Support', 'WhatsApp chats', 'Orders']);

type PortalSidebarProps = {
  variant?: 'merchant' | 'admin';
  /** Badge counts keyed by nav label. */
  badges?: Record<string, number>;
};

/** Labels fade in when the rail is expanded (mouse over it, or keyboard focus inside). */
const reveal =
'whitespace-nowrap opacity-0 transition-opacity duration-150 group-hover/side:opacity-100 group-focus-within/side:opacity-100';

export function PortalSidebar({ variant = 'merchant', badges = {} }: PortalSidebarProps) {
  const admin = variant === 'admin';
  const isAdmin = !!useAuth().user?.roles.includes('ADMIN');
  const visible = (items: NavItem[]) => admin && !isAdmin ? items.filter((i) => supportOnly.has(i.label)) : items;
  const primary = visible(admin ? adminPrimary : merchantPrimary).map((i) => ({ ...i, badge: badges[i.label] }));
  const secondary = visible(admin ? adminSecondary : merchantSecondary);

  const extras: NavItem[] = [
  ...(admin ? [] : [{ label: 'Add product', icon: PlusIcon, to: '/merchant/products/new' }]),
  { label: 'Help', icon: InfoIcon, to: admin ? undefined : '/merchant/help' },
  { label: 'Settings', icon: SettingsIcon, to: admin ? undefined : '/merchant/settings' }];


  return (
    <>
    <MobileNav admin={admin} primary={primary} secondary={secondary} extras={extras} />
    {/* The 88px rail keeps its place in the layout; the panel inside widens over
    // the page on hover, so nothing on the page moves. */}
    <aside className="sticky top-0 z-30 hidden h-screen w-[88px] shrink-0 md:block">
      <div className="group/side absolute inset-y-0 left-0 flex w-[88px] flex-col overflow-hidden border-r border-line bg-white transition-[width,box-shadow] duration-200 ease-out hover:w-60 hover:shadow-xl focus-within:w-60 focus-within:shadow-xl">
        <div className="flex h-[76px] shrink-0 items-center gap-3 border-b border-line px-6">
          <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full border-[3px] ${admin ? 'border-ink' : 'border-brand-dark'}`}>
            <PlusIcon className={`h-5 w-5 stroke-[3] ${admin ? 'text-ink' : 'text-brand'}`} aria-hidden="true" />
          </div>
          <span className={`text-sm font-semibold text-ink ${reveal}`}>{admin ? 'WakaTrade Admin' : 'Seller Centre'}</span>
        </div>

        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden px-6">
          {!admin &&
          <Link
            to="/merchant/products/new"
            aria-label="Add product"
            className="mt-6 flex h-11 shrink-0 items-center gap-3 rounded-xl bg-brand-dark text-white transition-colors duration-150 hover:bg-brand focus:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2">

              <span className="flex h-11 w-10 shrink-0 items-center justify-center">
                <PlusIcon className="h-5 w-5" aria-hidden="true" />
              </span>
              <span className={`pr-3 text-sm font-medium ${reveal}`}>Add product</span>
            </Link>
          }

          <nav aria-label="Primary" className="mt-6 flex flex-col gap-1">
            {primary.map((item) =>
            <SidebarLink key={item.label} item={item} />
            )}
            <div className="my-3 h-px w-full bg-line" role="separator" />
            {secondary.map((item) =>
            <SidebarLink key={item.label} item={item} />
            )}
          </nav>

          <div className="mt-auto flex flex-col gap-1 border-t border-line pb-5 pt-4">
            <SidebarLink item={{ label: 'Help', icon: InfoIcon, to: admin ? undefined : '/merchant/help' }} />
            <SidebarLink item={{ label: 'Settings', icon: SettingsIcon, to: admin ? undefined : '/merchant/settings' }} />
            <SignedInAs admin={admin} />
          </div>
        </div>
      </div>
    </aside>
    </>);

}

/** Sections in the phone tab bar; everything else is under "More". */
const MOBILE_TABS: Record<'merchant' | 'admin', string[]> = {
  merchant: ['Store overview', 'Orders', 'Products', 'Messages'],
  admin: ['Moderation', 'Support', 'WhatsApp chats']
};

/**
 * Phones: a bottom tab bar for the most used sections, and "More" with every
 * section, Help, Settings and sign-out. (The rail above is for md and up.)
 */
function MobileNav({ admin, primary, secondary, extras }: {admin: boolean;primary: NavItem[];secondary: NavItem[];extras: NavItem[];}) {
  const [open, setOpen] = useState(false);
  const location = useLocation();
  const all = [...primary, ...secondary];
  const tabs = MOBILE_TABS[admin ? 'admin' : 'merchant'].
  map((l) => all.find((i) => i.label === l)).
  filter((i): i is NavItem => !!i?.to);
  const moreBadge = all.filter((i) => !tabs.includes(i)).reduce((n, i) => n + (i.badge ?? 0), 0);

  // Close the menu after navigating; keep page content clear of the fixed bar.
  useEffect(() => setOpen(false), [location.pathname]);
  useEffect(() => {
    document.body.classList.add('pb-16', 'md:pb-0');
    return () => document.body.classList.remove('pb-16', 'md:pb-0');
  }, []);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  const tabCls = 'relative flex flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium';
  return (
    <>
      <nav aria-label="Sections" className="fixed inset-x-0 bottom-0 z-40 flex h-16 border-t border-line bg-white md:hidden">
        {tabs.map((t) => {
          const Icon = t.icon;
          return (
            <NavLink key={t.label} to={t.to!} className={({ isActive }) => `${tabCls} ${isActive ? 'text-brand-dark' : 'text-neutral-600'}`}>
              <span className="relative">
                <Icon className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
                {t.badge ? <span className="absolute -right-2 -top-1.5 rounded-full bg-amber-500 px-1 text-[10px] font-semibold leading-4 text-white">{t.badge}</span> : null}
              </span>
              {t.label === 'Store overview' ? 'Overview' : t.label}
            </NavLink>);

        })}
        <button type="button" onClick={() => setOpen(true)} aria-expanded={open} aria-controls="portal-more" className={`${tabCls} text-neutral-600`}>
          <span className="relative">
            <MenuIcon className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
            {moreBadge ? <span className="absolute -right-2 -top-1.5 rounded-full bg-amber-500 px-1 text-[10px] font-semibold leading-4 text-white">{moreBadge}</span> : null}
          </span>
          More
        </button>
      </nav>

      {open &&
      <div id="portal-more" role="dialog" aria-modal="true" aria-label="All sections" className="fixed inset-0 z-50 flex flex-col bg-white md:hidden">
          <div className="flex h-14 shrink-0 items-center justify-between border-b border-line px-4">
            <span className="font-semibold">{admin ? 'WakaTrade Admin' : 'Seller Centre'}</span>
            <button type="button" onClick={() => setOpen(false)} aria-label="Close menu" className="flex h-10 w-10 items-center justify-center rounded-lg hover:bg-canvas">
              <XIcon className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto px-4 py-3">
            <ul className="flex flex-col gap-1">
              {[...all, ...extras].filter((i) => i.to).map((i) => {
              const Icon = i.icon;
              return (
                <li key={i.label}>
                    <NavLink to={i.to!} className={({ isActive }) => `flex h-12 items-center gap-3 rounded-lg px-3 text-sm font-medium ${isActive ? 'bg-brand-soft text-brand-dark' : 'text-ink hover:bg-canvas'}`}>
                      <Icon className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
                      <span className="flex-1">{i.label}</span>
                      {i.badge ? <span className="rounded-full bg-amber-500 px-2 text-xs font-semibold leading-5 text-white">{i.badge}</span> : null}
                    </NavLink>
                  </li>);

            })}
            </ul>
          </div>
          <div className="border-t border-line px-4 py-3">
            <MobileSignOut admin={admin} />
          </div>
        </div>
      }
    </>);

}

function MobileSignOut({ admin }: {admin: boolean;}) {
  const auth = useAuth();
  const navigate = useNavigate();
  const u = auth.user;
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="min-w-0 text-sm">
        <span className="block truncate font-medium">{u?.name ?? 'Not signed in'}</span>
        <span className="block truncate text-xs text-neutral-500">{admin ? 'WakaTrade team' : u?.merchants[0]?.name ?? ''}</span>
      </span>
      <button type="button" onClick={() => void auth.logout().then(() => navigate('/staff/login'))} className="flex h-10 items-center gap-2 rounded-lg border border-line px-3 text-sm font-medium hover:bg-canvas">
        <LogOutIcon className="h-4 w-4" aria-hidden="true" /> Sign out
      </button>
    </div>);

}

/** The signed-in staff member, and sign-out. */
function SignedInAs({ admin }: {admin: boolean;}) {
  const auth = useAuth();
  const navigate = useNavigate();
  const u = auth.user;
  const initials = (u?.name ?? '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  const store = u?.merchants[0]?.name;
  const who = u ? `${u.name}${admin ? ', administrator' : store ? `, ${store}` : ''}` : 'Not signed in';
  return (
    <>
      <div className="mt-3 flex items-center gap-3" aria-label={`Signed in as ${who}`} title={who}>
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-ink text-xs font-semibold text-white">{initials}</span>
        <span className={`min-w-0 leading-tight ${reveal}`}>
          <span className="block truncate text-sm font-medium text-ink">{u?.name ?? 'Not signed in'}</span>
          <span className="block truncate text-xs text-neutral-500">{admin ? 'Administrator' : store ?? ''}</span>
        </span>
      </div>
      <button
        type="button"
        aria-label="Sign out"
        onClick={() => void auth.logout().then(() => navigate('/staff/login'))}
        className="mt-1 flex h-10 w-full items-center gap-3 rounded-lg text-neutral-600 hover:bg-canvas hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-brand">

        <span className="flex h-10 w-10 shrink-0 items-center justify-center">
          <LogOutIcon className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
        </span>
        <span className={`text-sm ${reveal}`}>Sign out</span>
      </button>
    </>);

}

function SidebarLink({ item }: {item: NavItem;}) {
  const Icon = item.icon;
  const base =
  'relative flex h-10 w-full items-center gap-3 rounded-lg transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand';
  const idle = 'text-neutral-600 hover:bg-canvas hover:text-ink';
  const label = item.badge ? `${item.label}, ${item.badge} waiting` : item.label;
  const icon =
  <span className="relative flex h-10 w-10 shrink-0 items-center justify-center">
      <Icon className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
      {item.badge ?
    <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-semibold text-white" aria-hidden="true">
          {item.badge}
        </span> :
    null}
    </span>;

  if (item.to) {
    return (
      <NavLink to={item.to} aria-label={label} className={({ isActive }) => `${base} ${isActive ? 'bg-brand-soft text-brand-dark' : idle}`}>
        {icon}
        <span className={`text-sm font-medium ${reveal}`}>{item.label}</span>
      </NavLink>);

  }
  return (
    <a href="#" aria-label={`${item.label} (coming soon)`} onClick={(e) => e.preventDefault()} className={`${base} ${idle} cursor-default`}>
      {icon}
      <span className={`text-sm ${reveal}`}>
        {item.label} <span className="ml-1 rounded bg-canvas px-1.5 py-0.5 text-[10px] font-medium text-neutral-500">Soon</span>
      </span>
    </a>);

}
