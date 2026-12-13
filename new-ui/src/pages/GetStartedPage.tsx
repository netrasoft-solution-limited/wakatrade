import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRightIcon, ShoppingBagIcon, StoreIcon } from 'lucide-react';
import { StoreLayout } from '../components/storefront/StoreLayout';
import { useAuth } from '../state/AuthStore';

/** “Get started”: choose between shopping (customer account) and selling (seller sign-up). */
export function GetStartedPage() {
  const auth = useAuth();
  const shopper = auth.hasRole('CUSTOMER');
  const seller = auth.hasRole('MERCHANT');

  return (
    <StoreLayout>
      <section className="mx-auto max-w-[960px] px-5 py-12">
        <h1 className="text-center text-3xl font-medium text-market-ink">Get started on WakaTrade</h1>
        <p className="mx-auto mt-3 max-w-xl text-center text-sm text-neutral-600">
          Tell us what you’d like to do. You can always do the other later.
        </p>

        <div className="mt-10 grid gap-5 md:grid-cols-2">
          <Choice
            icon={<ShoppingBagIcon className="h-6 w-6" aria-hidden="true" />}
            title="I want to shop"
            body="Buy from verified Nigerian sellers, pay securely with Paystack, and track your orders. Sign in or create your account with just your email; we send you a code, no password needed."
            to={shopper ? '/' : '/account'}
            action={shopper ? 'Continue shopping' : 'Create account or sign in'} />

          <Choice
            icon={<StoreIcon className="h-6 w-6" aria-hidden="true" />}
            title="I want to sell"
            body="Open a store, list your products and reach customers on WhatsApp and the web. Free to join, no monthly fee; you get paid every week."
            to={seller ? '/merchant' : '/sell/start'}
            action={seller ? 'Go to Seller Centre' : 'Start selling'}
            more={seller ? undefined : { to: '/sell', label: 'How selling works' }} />
        </div>
      </section>
    </StoreLayout>);

}

type ChoiceProps = {
  icon: ReactNode;
  title: string;
  body: string;
  to: string;
  action: string;
  more?: {to: string;label: string;};
};

function Choice({ icon, title, body, to, action, more }: ChoiceProps) {
  return (
    <div className="flex flex-col rounded border border-neutral-200 p-7">
      <span className="flex h-12 w-12 items-center justify-center rounded-sm bg-market-amber text-market-ink">{icon}</span>
      <h2 className="mt-5 text-xl font-medium text-market-ink">{title}</h2>
      <p className="mt-2 flex-1 text-sm leading-relaxed text-neutral-600">{body}</p>
      <div className="mt-6 flex flex-wrap items-center gap-4">
        <Link to={to} className="inline-flex h-11 items-center gap-2 rounded-sm bg-market-ink px-6 text-sm font-medium text-white transition-colors duration-150 hover:bg-market-amber hover:text-market-ink">
          {action} <ChevronRightIcon className="h-4 w-4" aria-hidden="true" />
        </Link>
        {more && <Link to={more.to} className="text-sm text-market-ink underline underline-offset-2">{more.label}</Link>}
      </div>
    </div>);

}
