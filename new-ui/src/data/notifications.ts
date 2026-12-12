import {
  AlertTriangleIcon,
  BellIcon,
  CheckCircle2Icon,
  ClockIcon,
  LandmarkIcon,
  PackageXIcon,
  ShoppingBagIcon,
  StarIcon,
  StoreIcon,
  MessageCircleIcon,
  LifeBuoyIcon,
  UserPlusIcon,
  XCircleIcon,
  type LucideIcon } from
'lucide-react';

/** GET /merchant/notifications item. */
export type AppNotification = {
  id: string;
  kind: string;
  title: string;
  body: string;
  link: string | null;
  createdAt: string;
  read: boolean;
};

export type NotificationFeed = {unread: number;items: AppNotification[];nextBefore: string | null;};

/** Icon and tone per kind; urgent kinds are amber or red. */
export const KIND: Record<string, {icon: LucideIcon;tone: string;}> = {
  order_new: { icon: ShoppingBagIcon, tone: 'bg-brand-soft text-brand-dark' },
  order_reminder: { icon: ClockIcon, tone: 'bg-amber-50 text-amber-700' },
  order_cancelled: { icon: XCircleIcon, tone: 'bg-red-50 text-red-700' },
  low_stock: { icon: AlertTriangleIcon, tone: 'bg-amber-50 text-amber-700' },
  listing_approved: { icon: CheckCircle2Icon, tone: 'bg-brand-soft text-brand-dark' },
  listing_rejected: { icon: PackageXIcon, tone: 'bg-red-50 text-red-700' },
  listing_removed: { icon: PackageXIcon, tone: 'bg-red-50 text-red-700' },
  store_approved: { icon: StoreIcon, tone: 'bg-brand-soft text-brand-dark' },
  store_rejected: { icon: StoreIcon, tone: 'bg-red-50 text-red-700' },
  payout_changed: { icon: LandmarkIcon, tone: 'bg-amber-50 text-amber-700' },
  team_joined: { icon: UserPlusIcon, tone: 'bg-canvas text-neutral-700' },
  review_new: { icon: StarIcon, tone: 'bg-amber-50 text-amber-700' },
  message_new: { icon: MessageCircleIcon, tone: 'bg-brand-soft text-brand-dark' },
  support_reply: { icon: LifeBuoyIcon, tone: 'bg-brand-soft text-brand-dark' },
  support_resolved: { icon: LifeBuoyIcon, tone: 'bg-canvas text-neutral-700' }
};

export const kindOf = (kind: string) => KIND[kind] ?? { icon: BellIcon, tone: 'bg-canvas text-neutral-700' };
