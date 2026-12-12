import { Link, NavLink, useNavigate } from 'react-router-dom';
import {
  LogOutIcon,
  BarChart3Icon,
  BellIcon,
  CreditCardIcon,
  FactoryIcon,
  InfoIcon,
  MessageSquareIcon,
  PackageIcon,
  PlusIcon,
  ScaleIcon,
  ScrollTextIcon,
  SettingsIcon,
  ShieldCheckIcon,
  ShoppingBagIcon,
  StarIcon,
  StoreIcon,
  TagIcon,
  TruckIcon,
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
{ label: 'Store overview', icon: FactoryIcon },
{ label: 'Products', icon: PackageIcon, to: '/merchant/products' },
{ label: 'Orders', icon: ShoppingBagIcon, to: '/merchant/orders' },
{ label: 'Customers', icon: UsersIcon },
{ label: 'Shipments', icon: TruckIcon },
{ label: 'Finance', icon: WalletIcon, to: '/merchant/finance' }];


const merchantSecondary: NavItem[] = [
{ label: 'Messages', icon: MessageSquareIcon },
{ label: 'Notifications', icon: BellIcon },
{ label: 'Analytics', icon: BarChart3Icon },
{ label: 'Reviews', icon: StarIcon },
{ label: 'Promotions', icon: TagIcon }];


const adminPrimary: NavItem[] = [
{ label: 'Moderation', icon: ShieldCheckIcon, to: '/admin/moderation' },
{ label: 'Merchants', icon: StoreIcon, to: '/admin/merchants' },
{ label: 'Orders', icon: ShoppingBagIcon },
{ label: 'Payments', icon: CreditCardIcon },
{ label: 'Disputes', icon: ScaleIcon }];


const adminSecondary: NavItem[] = [{ label: 'Audit log', icon: ScrollTextIcon, to: '/admin/audit' }];

type PortalSidebarProps = {
  variant?: 'merchant' | 'admin';
  /** Badge counts keyed by nav label. */
  badges?: Record<string, number>;
};

export function PortalSidebar({ variant = 'merchant', badges = {} }: PortalSidebarProps) {
  const admin = variant === 'admin';
  const primary = (admin ? adminPrimary : merchantPrimary).map((i) => ({ ...i, badge: badges[i.label] }));
  const secondary = admin ? adminSecondary : merchantSecondary;

  return (
    <aside className="sticky top-0 hidden h-screen w-[88px] shrink-0 flex-col items-center border-r border-line bg-white md:flex">
      <div className="flex h-[76px] w-full items-center justify-center border-b border-line">
        <div className={`flex h-10 w-10 items-center justify-center rounded-full border-[3px] ${admin ? 'border-ink' : 'border-brand-dark'}`}>
          <PlusIcon className={`h-5 w-5 stroke-[3] ${admin ? 'text-ink' : 'text-brand'}`} aria-hidden="true" />
        </div>
        <span className="sr-only">{admin ? 'WakaTrade Admin' : 'WakaTrade Seller Centre'}</span>
      </div>

      {!admin &&
      <Link
        to="/merchant/products/new"
        title="Add product"
        aria-label="Add product"
        className="mt-6 flex h-11 w-11 items-center justify-center rounded-xl bg-brand-dark text-white transition-colors duration-150 hover:bg-brand focus:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2">

          <PlusIcon className="h-5 w-5" />
        </Link>
      }

      <nav aria-label="Primary" className="mt-6 flex flex-col items-center gap-1">
        {primary.map((item) =>
        <SidebarLink key={item.label} item={item} />
        )}
        <div className="my-3 h-px w-12 bg-line" role="separator" />
        {secondary.map((item) =>
        <SidebarLink key={item.label} item={item} />
        )}
      </nav>

      <div className="mt-auto flex flex-col items-center gap-1 border-t border-line pb-5 pt-4">
        <SidebarLink item={{ label: 'Help', icon: InfoIcon }} />
        <SidebarLink item={{ label: 'Settings', icon: SettingsIcon }} />
        <SignedInAs admin={admin} />
      </div>
    </aside>);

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
      <div
        className="mt-3 flex h-10 w-10 items-center justify-center rounded-lg bg-ink text-xs font-semibold text-white"
        aria-label={`Signed in as ${who}`}
        title={who}>

        {initials}
      </div>
      <button
        type="button"
        title="Sign out"
        aria-label="Sign out"
        onClick={() => void auth.logout().then(() => navigate('/staff/login'))}
        className="mt-1 flex h-10 w-10 items-center justify-center rounded-lg text-neutral-600 hover:bg-canvas hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-brand">

        <LogOutIcon className="h-5 w-5" strokeWidth={1.75} />
      </button>
    </>);

}

function SidebarLink({ item }: {item: NavItem;}) {
  const Icon = item.icon;
  const base =
  'relative flex h-10 w-10 items-center justify-center rounded-lg transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand';
  const idle = 'text-neutral-600 hover:bg-canvas hover:text-ink';
  const label = item.badge ? `${item.label}, ${item.badge} waiting` : item.label;
  const badge = item.badge ?
  <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-semibold text-white" aria-hidden="true">
      {item.badge}
    </span> :
  null;
  if (item.to) {
    return (
      <NavLink to={item.to} title={label} aria-label={label} className={({ isActive }) => `${base} ${isActive ? 'bg-brand-soft text-brand-dark' : idle}`}>
        <Icon className="h-5 w-5" strokeWidth={1.75} />
        {badge}
      </NavLink>);

  }
  return (
    <a href="#" title={`${item.label} (coming soon)`} aria-label={`${item.label} (coming soon)`} onClick={(e) => e.preventDefault()} className={`${base} ${idle}`}>
      <Icon className="h-5 w-5" strokeWidth={1.75} />
    </a>);

}
