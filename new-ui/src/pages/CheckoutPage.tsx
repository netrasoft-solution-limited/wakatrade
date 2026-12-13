import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { AlertCircleIcon, BadgeCheckIcon, LockIcon, TagIcon, XIcon } from 'lucide-react';
import { nigerianStates } from '../data/catalogue';
import { paymentMethods, type PaymentMethod, type Quote } from '../data/customerOrders';
import { CustomerSignIn } from '../components/storefront/CustomerSignIn';
import { StoreLayout } from '../components/storefront/StoreLayout';
import { formatNaira } from '../lib/format';
import { api, ApiError, errorMessage, naira } from '../lib/api';
import { useShopperState } from '../hooks/useShopperState';
import { useAuth } from '../state/AuthStore';
import { useCart, type CheckedLine } from '../state/CartStore';
import { groupByMerchant } from './CartPage';

type Method = 'DELIVERY' | 'PICKUP';

/** A Nigerian mobile in any common form (0803…, +234 803…); the server checks again. */
const ngMobile = (v: string) => {
  const d = v.replace(/[\s\-().]/g, '').replace(/^\+/, '');
  const local = d.startsWith('234') ? d.slice(3) : d.startsWith('0') ? d.slice(1) : d;
  return /^[789][01]\d{8}$/.test(local);
};
const prettyPhone = (e164: string) => `${e164.slice(0, 4)} ${e164.slice(4, 7)} ${e164.slice(7, 10)} ${e164.slice(10)}`;

/** What the page shows per seller: the server's quote once a state is chosen, the cart before. */
type GroupPlan = {
  slug: string;
  name: string;
  lines: CheckedLine[];
  itemsTotal: number;
  delivery: {fee: number;days: string;} | null;
  pickup: string | null;
  method: Method | null;
  fee: number;
  discount: number;
  promotion: Quote['groups'][number]['promotion'];
};

export function CheckoutPage() {
  const cart = useCart();
  const auth = useAuth();
  const navigate = useNavigate();
  const summaryRef = useRef<HTMLDivElement>(null);
  // One key per checkout visit: resubmitting never creates a second order.
  const idempotencyKey = useRef(crypto.randomUUID());

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  // Starts from the state chosen on a product page; choosing here remembers it.
  const [state, setState] = useShopperState();
  const [area, setArea] = useState('');
  const [line, setLine] = useState('');
  const [instructions, setInstructions] = useState('');
  const [whatsappUpdates, setWhatsappUpdates] = useState(true);
  const [chosen, setChosen] = useState<Record<string, Method>>({});
  const [payment, setPayment] = useState<PaymentMethod>('CARD');
  const [tried, setTried] = useState(false);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteError, setQuoteError] = useState('');
  const [placing, setPlacing] = useState(false);
  const [placeError, setPlaceError] = useState('');
  // The code the customer applied (sent with every quote and the order); the box's text before applying.
  const [promoCode, setPromoCode] = useState('');
  const [promoInput, setPromoInput] = useState('');

  const user = auth.user;
  const isCustomer = !!user?.roles.includes('CUSTOMER');
  useEffect(() => {
    if (user && !name && user.name !== 'WakaTrade customer') setName(user.name);
    if (user?.phone && !phone) setPhone(prettyPhone(user.phone));
  }, [user]); // eslint-disable-line react-hooks/exhaustive-deps

  // The server prices delivery and totals (PRD §6.5); re-quote whenever the inputs change.
  const cartKey = cart.checked.map((l) => `${l.variantId}:${l.qty}:${l.variant.price}`).join('|');
  const requote = useMemo(
    () => async () => {
      if (!state) {
        setQuote(null);
        return null;
      }
      try {
        const q = await api<Quote>('/checkout/quote', { body: { state, methods: chosen, promoCode: promoCode || undefined } });
        setQuote(q);
        setQuoteError('');
        return q;
      } catch (e) {
        setQuoteError(errorMessage(e));
        return null;
      }
    },
    [state, chosen, promoCode]
  );
  useEffect(() => {
    void requote();
  }, [requote, cartKey]);

  if (!cart.ready) {
    return (
      <StoreLayout>
        <p className="mx-auto max-w-[1240px] px-5 py-16 text-sm text-neutral-600">Loading checkout…</p>
      </StoreLayout>);

  }
  if (cart.checked.length === 0 && !placing) return <Navigate to="/cart" replace />;

  const plans: GroupPlan[] = groupByMerchant(cart.checked).map(([slug, lines]) => {
    const g = quote?.groups.find((x) => x.store.slug === slug);
    return {
      slug,
      name: lines[0].store.name,
      lines,
      itemsTotal: g ? naira(g.itemsKobo) : lines.reduce((s, l) => s + l.variant.price * l.qty, 0),
      delivery: g?.options.delivery ? { fee: naira(g.options.delivery.feeKobo), days: g.options.delivery.etaText } : null,
      pickup: g?.options.pickup?.address ?? null,
      method: g?.method ?? null,
      fee: g ? naira(g.deliveryFeeKobo) : 0,
      discount: g ? naira(g.discountKobo) : 0,
      promotion: g?.promotion ?? null
    };
  });

  const needsAddress = plans.some((p) => p.method === 'DELIVERY');
  const itemsTotal = quote ? naira(quote.itemsKobo) : plans.reduce((s, p) => s + p.itemsTotal, 0);
  const deliveryTotal = quote ? naira(quote.deliveryKobo) : 0;
  const discountTotal = quote ? naira(quote.discountKobo) : 0;
  const grandTotal = quote ? naira(quote.grandTotalKobo) : itemsTotal;
  // A code that was sent but doesn't apply is shown with the reason, and not sent with the order.
  const promoProblem = promoCode && quote?.promo && !quote.promo.applied ? quote.promo.message : '';

  const errors: Record<string, string> = {};
  if (tried) {
    if (!isCustomer) errors['co-signin'] = 'Sign in with WhatsApp or an SMS code to place your order.';
    if (name.trim().length < 2) errors['co-name'] = 'Enter your full name.';
    if (!ngMobile(phone)) errors['co-phone'] = 'Enter a Nigerian mobile number, such as 0803 555 0142.';
    if (!state) errors['co-state'] = 'Choose your state.';
    if (state && !area.trim()) errors['co-area'] = 'Enter your city or area.';
    if (needsAddress && line.trim().length < 5) errors['co-line'] = 'Enter your street address.';
    plans.
    filter((p) => quote && !p.method).
    forEach((p) => {
      errors[`co-method-${p.slug}`] = `${p.name} doesn’t deliver to ${state} and has no pickup. Remove their items from your cart to continue.`;
    });
  }
  const errorList = Object.entries(errors);

  const place = async () => {
    setTried(true);
    setPlaceError('');
    const ok =
    isCustomer &&
    name.trim().length >= 2 &&
    ngMobile(phone) &&
    state &&
    area.trim() && (
    !needsAddress || line.trim().length >= 5) &&
    quote?.canPlaceOrder;
    if (!ok || cart.hasIssues) {
      requestAnimationFrame(() => summaryRef.current?.focus());
      return;
    }
    setPlacing(true);
    try {
      const order = await api<{ref: string;}>('/checkout/orders', {
        body: {
          idempotencyKey: idempotencyKey.current,
          contactName: name.trim(),
          contactPhone: phone.trim(),
          address: { state, area: area.trim(), line: needsAddress ? line.trim() : '', instructions: instructions.trim() },
          methods: Object.fromEntries(quote!.groups.filter((g) => g.method).map((g) => [g.store.slug, g.method])),
          paymentMethod: payment,
          whatsappUpdates,
          promoCode: promoCode && !promoProblem ? promoCode : undefined,
          // Explicit confirmation: the order is refused if the total moved (PRD §7.4).
          expectedTotalKobo: quote!.grandTotalKobo
        }
      });
      await cart.refresh();
      try {
        // Straight to the payment partner's page; it sends the customer back to the order.
        const pay = await api<{authorizationUrl: string;}>(`/orders/${order.ref}/payments`, { method: 'POST', body: {} });
        window.location.assign(pay.authorizationUrl);
      } catch {
        navigate(`/orders/${order.ref}`);
      }
    } catch (e) {
      setPlacing(false);
      const code = e instanceof ApiError ? e.code : undefined;
      if (code === 'CART_CHANGED' || code === 'OUT_OF_STOCK') {
        await cart.refresh();
        setPlaceError(code === 'OUT_OF_STOCK' ? 'Some items sold out while you were checking out. Review your cart.' : errorMessage(e));
      } else if (code === 'TOTAL_CHANGED') {
        const q = await requote();
        setPlaceError(`The total changed${q ? ` to ${formatNaira(naira(q.grandTotalKobo))}` : ''}. Check it and place your order again.`);
      } else {
        setPlaceError(errorMessage(e));
      }
      requestAnimationFrame(() => summaryRef.current?.focus());
    }
  };

  const inputCls = (id: string) =>
  `h-11 w-full rounded-sm border bg-white px-3 text-sm focus:outline-none focus:ring-2 ${
  errors[id] ? 'border-red-500 focus:ring-red-200' : 'border-neutral-300 focus:border-market-ink focus:ring-market-amber/40'}`;

  return (
    <StoreLayout>
      <div className="mx-auto max-w-[1240px] px-5 py-8">
        <h1 className="text-3xl font-medium">Checkout</h1>

        {cart.hasIssues &&
        <div role="alert" className="mt-5 rounded-sm border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
            Some items in your cart changed.{' '}
            <Link to="/cart" className="font-semibold underline">Review your cart</Link> before placing the order.
          </div>
        }

        {(placeError || quoteError) &&
        <div ref={errorList.length ? undefined : summaryRef} tabIndex={-1} role="alert" className="mt-5 rounded-sm border border-red-300 bg-red-50 p-4 text-sm text-red-800 focus:outline-none">
            {placeError || quoteError}
          </div>
        }

        {errorList.length > 0 &&
        <div ref={summaryRef} tabIndex={-1} role="alert" className="mt-5 rounded-sm border border-red-300 bg-red-50 p-4 focus:outline-none">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-red-800">
              <AlertCircleIcon className="h-4 w-4" aria-hidden="true" />
              Check the following before placing your order
            </h2>
            <ul className="mt-2 list-disc space-y-1 pl-9 text-sm text-red-800">
              {errorList.map(([id, msg]) =>
            <li key={id}>
                  <a
                href={`#${id}`}
                onClick={(e) => {
                  e.preventDefault();
                  document.getElementById(id)?.focus();
                }}
                className="underline underline-offset-2">

                    {msg}
                  </a>
                </li>
            )}
            </ul>
          </div>
        }

        <div className="mt-6 grid gap-8 lg:grid-cols-[minmax(0,1fr)_380px]">
          <div className="flex flex-col gap-6">
            <Section title="Contact">
              <div id="co-signin" tabIndex={-1} className="focus:outline-none">
                {user === undefined ?
                <p className="text-sm text-neutral-600">Checking your account…</p> :
                isCustomer && user ?
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-sm bg-market-paper px-3 py-2.5 text-sm">
                    <span>
                      Signed in as <span className="font-medium">{user.email ?? (user.phone ? prettyPhone(user.phone) : 'you')}</span>
                    </span>
                    <button type="button" onClick={() => void auth.logout()} className="text-neutral-600 underline underline-offset-2">
                      Not you?
                    </button>
                  </div> :
                user ?
                <div className="rounded-sm bg-amber-50 px-3 py-2.5 text-sm text-amber-950">
                    You’re signed in to a staff account. <button type="button" onClick={() => void auth.logout()} className="font-medium underline">Sign out</button> to shop as a customer.
                  </div> :

                <CustomerSignIn intro="Sign in with your email to place your order. We’ll send you a code; your cart is kept." />
                }
                {errors['co-signin'] && <p className="mt-2 text-sm text-red-700">{errors['co-signin']}</p>}
              </div>
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <Field id="co-name" label="Full name" error={errors['co-name']} hint="So the seller knows who to deliver to.">
                  <input id="co-name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} className={inputCls('co-name')} {...aria('co-name', errors, true)} />
                </Field>
                <Field id="co-phone" label="Phone number" error={errors['co-phone']} hint="For the seller or courier to reach you about delivery.">
                  <input id="co-phone" type="tel" autoComplete="tel" inputMode="tel" placeholder="0803 555 0142" value={phone} onChange={(e) => setPhone(e.target.value)} className={inputCls('co-phone')} {...aria('co-phone', errors, true)} />
                </Field>
              </div>
              <label className="mt-4 flex cursor-pointer items-start gap-2.5 text-sm">
                <input type="checkbox" checked={whatsappUpdates} onChange={(e) => setWhatsappUpdates(e.target.checked)} className="mt-0.5 h-4 w-4 accent-market-ink" />
                <span>
                  Send me order updates on WhatsApp
                  <span className="block text-xs text-neutral-500">Payment, dispatch and delivery messages only. You can stop them at any time.</span>
                </span>
              </label>
            </Section>

            <Section title="Delivery address">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field id="co-state" label="State" error={errors['co-state']}>
                  <select id="co-state" value={state} onChange={(e) => setState(e.target.value)} className={inputCls('co-state')} {...aria('co-state', errors)}>
                    <option value="">Choose your state</option>
                    {nigerianStates.map((s) =>
                    <option key={s} value={s}>{s}</option>
                    )}
                  </select>
                </Field>
                <Field id="co-area" label="City or area" error={errors['co-area']}>
                  <input id="co-area" placeholder="e.g. Yaba" value={area} onChange={(e) => setArea(e.target.value)} className={inputCls('co-area')} {...aria('co-area', errors)} />
                </Field>
                {needsAddress &&
                <>
                    <div className="sm:col-span-2">
                      <Field id="co-line" label="Street address" error={errors['co-line']}>
                        <input
                        id="co-line"
                        autoComplete="street-address"
                        placeholder="House number, street, nearest landmark"
                        value={line}
                        onChange={(e) => setLine(e.target.value)}
                        className={inputCls('co-line')}
                        {...aria('co-line', errors)} />

                      </Field>
                    </div>
                    <div className="sm:col-span-2">
                      <Field id="co-notes" label="Delivery instructions (optional)">
                        <input id="co-notes" placeholder="e.g. Call when you reach the gate" value={instructions} onChange={(e) => setInstructions(e.target.value)} className={inputCls('co-notes')} />
                      </Field>
                    </div>
                  </>
                }
              </div>
            </Section>

            <Section title="Delivery options">
              {!state ?
              <p className="text-sm text-neutral-600">Choose your state above to see delivery options and fees for each seller.</p> :

              <div className="flex flex-col gap-4">
                  {plans.length > 1 &&
                <p className="text-sm text-neutral-600">Each seller sends their items separately, so they may arrive on different days.</p>
                }
                  {!quote && !quoteError && <p className="text-sm text-neutral-600" aria-busy="true">Getting delivery options…</p>}
                  {quote && plans.map((p) =>
                <fieldset key={p.slug} className="rounded-sm border border-neutral-200 p-4" aria-describedby={errors[`co-method-${p.slug}`] ? `co-method-${p.slug}-error` : undefined}>
                      <legend className="flex items-center gap-1.5 px-1 text-sm font-medium">
                        <BadgeCheckIcon className="h-4 w-4 text-market-amberDark" aria-hidden="true" />
                        {p.name}
                        <span className="font-normal text-neutral-500">· {p.lines.length} {p.lines.length === 1 ? 'item' : 'items'}</span>
                      </legend>
                      <div className="mt-2 flex flex-col gap-2" id={`co-method-${p.slug}`} tabIndex={-1}>
                        <MethodOption
                      name={`m-${p.slug}`}
                      checked={p.method === 'DELIVERY'}
                      disabled={!p.delivery}
                      onChange={() => setChosen((c) => ({ ...c, [p.slug]: 'DELIVERY' }))}
                      title={p.delivery ? `Delivery to ${state} · ${p.delivery.days}` : `No delivery to ${state}`}
                      price={p.delivery ? formatNaira(p.delivery.fee) : undefined} />

                        <MethodOption
                      name={`m-${p.slug}`}
                      checked={p.method === 'PICKUP'}
                      disabled={!p.pickup}
                      onChange={() => setChosen((c) => ({ ...c, [p.slug]: 'PICKUP' }))}
                      title={p.pickup ? `Pick up from ${p.pickup}` : 'No pickup available'}
                      price={p.pickup ? 'Free' : undefined} />

                      </div>
                      {errors[`co-method-${p.slug}`] &&
                  <p id={`co-method-${p.slug}-error`} className="mt-2 text-sm text-red-700">{errors[`co-method-${p.slug}`]}</p>
                  }
                    </fieldset>
                )}
                </div>
              }
            </Section>

            <Section title="Payment">
              <div className="flex flex-col gap-2" role="radiogroup" aria-label="Payment method">
                {paymentMethods.map((m) =>
                <MethodOption
                  key={m.id}
                  name="payment"
                  checked={payment === m.id}
                  onChange={() => setPayment(m.id)}
                  title={m.label}
                  sub={m.hint} />

                )}
              </div>
              <p className="mt-3 flex items-start gap-1.5 text-xs text-neutral-500">
                <LockIcon className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                You’ll pay on our payment partner’s secure page. We never see your card details.
              </p>
            </Section>
          </div>

          <aside className="h-fit rounded border border-neutral-200 p-5 lg:sticky lg:top-6" aria-label="Order summary">
            <h2 className="text-lg font-medium">Order summary</h2>
            <ul className="mt-4 space-y-4">
              {plans.map((p) =>
              <li key={p.slug} className="text-sm">
                  <p className="font-medium">{p.name}</p>
                  <ul className="mt-1 space-y-1 text-neutral-700">
                    {p.lines.map((l) =>
                  <li key={l.variantId} className="flex justify-between gap-3">
                        <span className="min-w-0">
                          {l.qty} × {l.product?.name}
                          {l.variant?.name ? ` (${l.variant.name})` : ''}
                        </span>
                        <span className="tabular-nums">{formatNaira(l.variant.price * l.qty)}</span>
                      </li>
                  )}
                    {p.promotion && p.discount > 0 &&
                  <li className="flex justify-between gap-3 text-emerald-700">
                        <span className="min-w-0">{p.promotion.code ?? p.promotion.name} · {p.promotion.label}</span>
                        <span className="tabular-nums">−{formatNaira(p.discount)}</span>
                      </li>
                  }
                    <li className="flex justify-between gap-3 text-neutral-500">
                      <span>{!quote ? 'Delivery' : p.method === 'PICKUP' ? 'Pickup' : p.method === 'DELIVERY' ? `Delivery · ${p.delivery?.days ?? ''}` : 'Delivery unavailable'}</span>
                      <span className="tabular-nums">{!quote || !p.method ? '—' : p.fee ? formatNaira(p.fee) : 'Free'}</span>
                    </li>
                  </ul>
                </li>
              )}
            </ul>
            <dl className="mt-5 space-y-1.5 border-t border-neutral-200 pt-4 text-sm">
              <div className="flex justify-between">
                <dt>Items</dt>
                <dd className="tabular-nums">{formatNaira(itemsTotal)}</dd>
              </div>
              <div className="flex justify-between">
                <dt>Delivery</dt>
                <dd className="tabular-nums">{quote ? formatNaira(deliveryTotal) : 'Choose your state'}</dd>
              </div>
              {discountTotal > 0 &&
              <div className="flex justify-between text-emerald-700">
                  <dt>Promotions</dt>
                  <dd className="tabular-nums">−{formatNaira(discountTotal)}</dd>
                </div>
              }
              <div className="flex justify-between pt-2 text-lg font-semibold">
                <dt>Total</dt>
                <dd className="tabular-nums">{formatNaira(grandTotal)}</dd>
              </div>
            </dl>
            <div className="mt-4 border-t border-neutral-200 pt-4">
              {promoCode && !promoProblem ?
              <p className="flex items-center justify-between gap-2 text-sm">
                  <span className="flex items-center gap-1.5 font-medium text-emerald-700"><TagIcon className="h-4 w-4" aria-hidden="true" />{promoCode.toUpperCase()}{quote ? ' applied' : ' — checked once you choose your state'}</span>
                  <button type="button" onClick={() => {setPromoCode('');setPromoInput('');}} className="flex items-center gap-1 text-xs text-neutral-600 hover:text-ink" aria-label={`Remove code ${promoCode}`}><XIcon className="h-3.5 w-3.5" aria-hidden="true" />Remove</button>
                </p> :

              <form onSubmit={(e) => {e.preventDefault();setPromoCode(promoInput.trim());}} className="flex gap-2">
                  <label htmlFor="co-promo" className="sr-only">Promo code</label>
                  <input id="co-promo" value={promoInput} onChange={(e) => setPromoInput(e.target.value)} maxLength={30} placeholder="Promo code" autoCapitalize="characters" className="h-10 min-w-0 flex-1 rounded-sm border border-neutral-300 bg-white px-3 text-sm uppercase placeholder:normal-case focus:border-market-ink focus:outline-none focus:ring-2 focus:ring-market-amber/40" aria-describedby={promoProblem ? 'co-promo-error' : undefined} aria-invalid={!!promoProblem && !quote?.promo?.betterOffer} />
                  <button type="submit" disabled={!promoInput.trim()} className="h-10 rounded-sm border border-market-ink px-4 text-sm font-medium hover:bg-neutral-50 disabled:opacity-50">Apply</button>
                </form>
              }
              {promoProblem && <p id="co-promo-error" role="alert" className={`mt-2 text-xs ${quote?.promo?.betterOffer ? 'text-emerald-700' : 'text-red-700'}`}>{promoProblem}</p>}
            </div>
            <button
              type="button"
              onClick={() => void place()}
              disabled={placing}
              aria-busy={placing}
              className="mt-5 h-12 w-full rounded-sm bg-market-amber text-sm font-semibold hover:bg-market-amberDark disabled:opacity-60">

              {placing ? 'Placing your order…' : `Place order and pay ${quote ? formatNaira(grandTotal) : ''}`}
            </button>
            <p className="mt-3 text-xs text-neutral-500">
              We hold your items for {paymentMethods.find((m) => m.id === payment)?.holdMinutes} minutes while you pay.
            </p>
            <p className="mt-2 text-xs text-neutral-500">
              By placing your order you agree to our <Link to="/terms" className="underline">Terms of use</Link> and <Link to="/privacy" className="underline">Privacy policy</Link>.
            </p>
          </aside>
        </div>
      </div>
    </StoreLayout>);

}

function aria(id: string, errors: Record<string, string>, hasHint = false) {
  const describedBy = [errors[id] ? `${id}-error` : '', hasHint ? `${id}-hint` : ''].filter(Boolean).join(' ');
  return { 'aria-invalid': errors[id] ? true : undefined, 'aria-describedby': describedBy || undefined };
}

function Section({ title, children }: {title: string;children: ReactNode;}) {
  return (
    <section className="rounded border border-neutral-200 p-5">
      <h2 className="text-lg font-medium">{title}</h2>
      <div className="mt-4">{children}</div>
    </section>);

}

function Field({ id, label, hint, error, children }: {id: string;label: string;hint?: string;error?: string;children: ReactNode;}) {
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium">{label}</label>
      <div className="mt-1.5">{children}</div>
      {error && <p id={`${id}-error`} className="mt-1.5 text-sm text-red-700">{error}</p>}
      {hint && <p id={`${id}-hint`} className="mt-1 text-xs text-neutral-500">{hint}</p>}
    </div>);

}

function MethodOption({
  name,
  checked,
  disabled,
  onChange,
  title,
  sub,
  price








}: {name: string;checked: boolean;disabled?: boolean;onChange: () => void;title: string;sub?: string;price?: string;}) {
  return (
    <label
      className={`flex items-center gap-3 rounded-sm border px-3 py-2.5 text-sm ${
      disabled ? 'cursor-not-allowed border-neutral-100 text-neutral-400' : checked ? 'cursor-pointer border-market-ink' : 'cursor-pointer border-neutral-200 hover:border-neutral-400'}`
      }>

      <input type="radio" name={name} checked={checked} disabled={disabled} onChange={onChange} className="h-4 w-4 accent-market-ink" />
      <span className="flex-1">
        {title}
        {sub && <span className="block text-xs text-neutral-500">{sub}</span>}
      </span>
      {price && <span className="font-medium tabular-nums">{price}</span>}
    </label>);

}

export { prettyPhone };

