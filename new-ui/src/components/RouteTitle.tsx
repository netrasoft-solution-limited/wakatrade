import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';

/** Browser-tab titles by route. Pages with a name of their own (a product) set it themselves. */
const TITLES: [RegExp, string][] = [
[/^\/$/, 'WakaTrade — shop from verified Nigerian sellers'],
[/^\/search/, 'Search'],
[/^\/product\//, 'Product'],
[/^\/store\//, 'Store'],
[/^\/help\//, 'Help request'],
[/^\/cart/, 'Your cart'],
[/^\/checkout/, 'Checkout'],
[/^\/orders\//, 'Your order'],
[/^\/account/, 'Your account'],
[/^\/get-started/, 'Get started'],
[/^\/sell\/start/, 'Start selling'],
[/^\/sell/, 'WakaTrade for sellers — sell on WhatsApp and the web'],
[/^\/privacy/, 'Privacy policy'],
[/^\/terms/, 'Terms of use'],
[/^\/staff\/login/, 'Sign in'],
[/^\/staff\/(invite|join)/, 'Join the team'],
[/^\/staff\/reset/, 'Reset password'],
[/^\/merchant\/overview/, 'Store overview'],
[/^\/merchant\/products\/new/, 'Add product'],
[/^\/merchant\/products\/.+/, 'Edit product'],
[/^\/merchant\/products/, 'Products'],
[/^\/merchant\/orders/, 'Orders'],
[/^\/merchant\/customers/, 'Customers'],
[/^\/merchant\/shipments/, 'Shipments'],
[/^\/merchant\/finance/, 'Finance'],
[/^\/merchant\/messages/, 'Messages'],
[/^\/merchant\/notifications/, 'Notifications'],
[/^\/merchant\/analytics/, 'Analytics'],
[/^\/merchant\/reviews/, 'Reviews'],
[/^\/merchant\/promotions/, 'Promotions'],
[/^\/merchant\/help/, 'Help'],
[/^\/merchant\/settings/, 'Settings'],
[/^\/admin\/moderation/, 'Moderation · Admin'],
[/^\/admin\/merchants/, 'Merchants · Admin'],
[/^\/admin\/reviews/, 'Reviews · Admin'],
[/^\/admin\/support/, 'Support · Admin'],
[/^\/admin\/team/, 'Team · Admin'],
[/^\/admin\/chats/, 'WhatsApp chats · Admin'],
[/^\/admin\/refunds/, 'Refunds · Admin'],
[/^\/admin\/orders/, 'Orders · Admin'],
[/^\/admin\/payments/, 'Payments · Admin'],
[/^\/admin\/commission/, 'Commission · Admin'],
[/^\/admin\/payouts/, 'Payouts · Admin'],
[/^\/admin\/customers/, 'Customers · Admin'],
[/^\/admin\/audit/, 'Audit log · Admin']];


export const pageTitle = (name: string) => name.startsWith('WakaTrade') ? name : `${name} · WakaTrade`;

export function RouteTitle() {
  const { pathname } = useLocation();
  useEffect(() => {
    document.title = pageTitle(TITLES.find(([re]) => re.test(pathname))?.[1] ?? 'WakaTrade');
  }, [pathname]);
  return null;
}
