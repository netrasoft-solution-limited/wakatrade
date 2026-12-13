import { Link } from 'react-router-dom';
import { BadgeCheckIcon, BarChart3Icon, CalendarCheckIcon, CheckIcon, ChevronRightIcon, LockIcon, MessageCircleIcon, ShieldCheckIcon } from 'lucide-react';
import { SellerLayout } from '../../components/seller/SellerLayout';
import { useSite } from '../../hooks/useSite';

const WHY = [
{ icon: LockIcon, title: 'Paid before you ship', body: 'Customers pay through Paystack. You only start on an order once the payment is confirmed, so there’s no chasing money.' },
{ icon: CalendarCheckIcon, title: 'Weekly payouts', body: 'Money from a sale becomes payable 3 days after delivery and is paid into your Nigerian bank account every week.' },
{ icon: MessageCircleIcon, title: 'On WhatsApp and the web', body: 'Shoppers find your products on the WakaTrade website and by chatting with our WhatsApp shopping assistant.' },
{ icon: BarChart3Icon, title: 'Tools to grow', body: 'Promotions, sales analytics, customer messages and reviews, all in Seller Centre, on your phone or computer.' }];


const STEPS = [
{ title: 'Sign up with your email', body: 'Tell us about your business. It takes a few minutes, and you can start adding products straight away.' },
{ title: 'Add products and delivery fees', body: 'Upload photos, set prices and stock, and choose the states you deliver to or offer pickup.' },
{ title: 'We review your store', body: 'Our team checks new stores, usually within 2 working days, and each listing before it goes live.' },
{ title: 'Sell and get paid', body: 'Accept orders, deliver, and receive your money every week.' }];


const NEED = [
'An email address',
'Your business name and address',
'A Nigerian bank account for payouts',
'Photos and prices of what you sell',
'A CAC number if you have one (optional)'];


const FAQ = [
{ q: 'Do I need a registered business?', a: 'No. If your business is registered, add your CAC number; it helps customers trust you, but it isn’t required.' },
{ q: 'Who delivers the orders?', a: 'You do, with your own rider or courier, and you set your delivery fee for each state you cover. You can also let customers pick up from your shop. You keep the delivery fees.' },
{ q: 'When and how do I get paid?', a: 'Every week, to the bank account you add in Seller Centre. Money from an order becomes payable 3 days after it’s delivered, giving customers time to report a problem.' },
{ q: 'What if a customer cancels or I can’t fulfil an order?', a: 'The customer gets a full refund automatically and you aren’t charged commission on that order.' },
{ q: 'Can my staff help run the store?', a: 'Yes. Invite them from Seller Centre. They can manage products and orders; only owners can change payouts, delivery fees and the team.' }];


/** “Sell on WakaTrade”: the landing page for sellers, separate from the shop. */
export function SellerLanding() {
  const site = useSite();
  const rate = site?.defaultCommissionPercent;

  return (
    <SellerLayout>
      {/* Hero */}
      <section className="bg-gradient-to-b from-brand-soft/60 to-white">
        <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 py-14 sm:px-6 lg:grid-cols-[1.1fr_1fr] lg:py-20">
          <div>
            <p className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-xs font-medium text-brand-dark ring-1 ring-brand/30">
              <BadgeCheckIcon className="h-3.5 w-3.5" aria-hidden="true" /> For Nigerian businesses of every size
            </p>
            <h1 className="mt-4 text-4xl font-semibold tracking-tight sm:text-5xl">Sell to customers across Nigeria, on WhatsApp and the web</h1>
            <p className="mt-4 max-w-xl text-lg text-neutral-700">List your products once. Shoppers find them on WakaTrade and pay through Paystack before you ship. You get paid every week.</p>
            <div className="mt-7 flex flex-wrap items-center gap-3">
              <Link to="/sell/start" className="inline-flex h-12 items-center gap-2 rounded-lg bg-brand-dark px-6 text-base font-semibold text-white hover:bg-brand">
                Get started <ChevronRightIcon className="h-4 w-4" aria-hidden="true" />
              </Link>
              <Link to="/staff/login?next=/merchant/overview" className="inline-flex h-12 items-center rounded-lg px-4 text-base font-medium text-ink hover:bg-white">I already sell here</Link>
            </div>
            <p className="mt-3 text-sm text-neutral-600">Free to join. No monthly fee.</p>
          </div>

          {/* An illustration of Seller Centre, not real data. */}
          <div aria-hidden="true" className="mx-auto w-full max-w-sm rounded-2xl border border-line bg-white p-5 shadow-xl shadow-brand/10">
            <p className="text-xs font-medium uppercase tracking-wider text-neutral-500">New order</p>
            <p className="mt-1 text-lg font-semibold">2 × Ankara fabric, 6 yards</p>
            <p className="text-sm text-neutral-600">Delivery to Ibadan, Oyo</p>
            <div className="mt-4 flex items-center justify-between rounded-xl bg-canvas px-4 py-3">
              <span className="text-sm text-neutral-600">Paid by card</span>
              <span className="text-xl font-semibold tabular-nums">₦32,500</span>
            </div>
            <p className="mt-3 flex items-center gap-1.5 text-sm font-medium text-brand-dark"><ShieldCheckIcon className="h-4 w-4" />Payment confirmed by Paystack</p>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <span className="flex h-10 items-center justify-center rounded-lg bg-brand-dark text-sm font-medium text-white">Accept order</span>
              <span className="flex h-10 items-center justify-center rounded-lg border border-line text-sm font-medium">Message buyer</span>
            </div>
          </div>
        </div>
      </section>

      {/* Why */}
      <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6" aria-labelledby="why-heading">
        <h2 id="why-heading" className="text-2xl font-semibold tracking-tight sm:text-3xl">Why sell on WakaTrade</h2>
        <ul className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {WHY.map((w) =>
          <li key={w.title} className="rounded-2xl border border-line p-5">
              <w.icon className="h-6 w-6 text-brand-dark" aria-hidden="true" />
              <h3 className="mt-3 font-semibold">{w.title}</h3>
              <p className="mt-1.5 text-sm text-neutral-600">{w.body}</p>
            </li>
          )}
        </ul>
      </section>

      {/* How it works */}
      <section className="bg-canvas" aria-labelledby="how-heading">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <h2 id="how-heading" className="text-2xl font-semibold tracking-tight sm:text-3xl">How it works</h2>
          <ol className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map((s, i) =>
            <li key={s.title} className="rounded-2xl bg-white p-5 ring-1 ring-line">
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-brand-dark text-sm font-semibold text-white">{i + 1}</span>
                <h3 className="mt-3 font-semibold">{s.title}</h3>
                <p className="mt-1.5 text-sm text-neutral-600">{s.body}</p>
              </li>
            )}
          </ol>
        </div>
      </section>

      {/* Fees and what you need */}
      <section className="mx-auto grid max-w-6xl gap-6 px-4 py-16 sm:px-6 lg:grid-cols-2">
        <div className="rounded-2xl border border-line p-6" aria-labelledby="fees-heading">
          <h2 id="fees-heading" className="text-xl font-semibold">Simple fees</h2>
          <p className="mt-3 text-4xl font-semibold tabular-nums">{rate !== undefined ? `${rate}%` : '—'}<span className="ml-2 text-base font-normal text-neutral-600">commission per sale</span></p>
          <ul className="mt-4 flex flex-col gap-2 text-sm text-neutral-700">
            {['No sign-up fee and no monthly fee', 'Charged only when you sell, on the item price after your own discounts', 'Never on delivery fees: you keep those', 'Some categories have their own rate; you see the rate on every order'].map((t) =>
            <li key={t} className="flex items-start gap-2"><CheckIcon className="mt-0.5 h-4 w-4 shrink-0 text-brand-dark" aria-hidden="true" />{t}</li>
            )}
          </ul>
        </div>
        <div className="rounded-2xl border border-line p-6" aria-labelledby="need-heading">
          <h2 id="need-heading" className="text-xl font-semibold">What you’ll need</h2>
          <ul className="mt-4 flex flex-col gap-2 text-sm text-neutral-700">
            {NEED.map((t) =>
            <li key={t} className="flex items-start gap-2"><CheckIcon className="mt-0.5 h-4 w-4 shrink-0 text-brand-dark" aria-hidden="true" />{t}</li>
            )}
          </ul>
          <Link to="/sell/start" className="mt-6 inline-flex h-11 items-center gap-2 rounded-lg bg-brand-dark px-5 text-sm font-semibold text-white hover:bg-brand">Get started <ChevronRightIcon className="h-4 w-4" aria-hidden="true" /></Link>
        </div>
      </section>

      {/* FAQ */}
      <section className="mx-auto max-w-3xl px-4 pb-16 sm:px-6" aria-labelledby="faq-heading">
        <h2 id="faq-heading" className="text-2xl font-semibold tracking-tight">Questions sellers ask</h2>
        <div className="mt-6 flex flex-col gap-2">
          {FAQ.map((f) =>
          <details key={f.q} className="group rounded-xl border border-line px-4 py-3 open:bg-canvas/50">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 font-medium [&::-webkit-details-marker]:hidden">
                {f.q}
                <ChevronRightIcon className="h-4 w-4 shrink-0 text-neutral-400 transition-transform group-open:rotate-90" aria-hidden="true" />
              </summary>
              <p className="mt-2 text-sm text-neutral-700">{f.a}</p>
            </details>
          )}
        </div>
      </section>

      {/* Final call */}
      <section className="bg-brand-dark">
        <div className="mx-auto flex max-w-6xl flex-col items-start gap-4 px-4 py-12 text-white sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div>
            <h2 className="text-2xl font-semibold">Ready to start selling?</h2>
            <p className="mt-1 text-white/80">Sign up with your email in a few minutes.</p>
          </div>
          <Link to="/sell/start" className="inline-flex h-12 items-center gap-2 rounded-lg bg-white px-6 text-base font-semibold text-brand-dark hover:bg-brand-soft">Get started <ChevronRightIcon className="h-4 w-4" aria-hidden="true" /></Link>
        </div>
      </section>
    </SellerLayout>);

}
