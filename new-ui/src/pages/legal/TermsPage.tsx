import { Link } from 'react-router-dom';
import { COMPANY, CONTACT_EMAIL } from '../../data/company';
import { LegalPage } from './LegalPage';

const mail = <a href={`mailto:${CONTACT_EMAIL}`} className="underline">{CONTACT_EMAIL}</a>;

/**
 * Terms of use. Each rule here mirrors how the platform behaves (payment holds,
 * acceptance window, automatic refunds); change them together.
 */
export function TermsPage() {
  return (
    <LegalPage
      title="Terms of use"
      intro={<>
          <p>These terms apply when you use WakaTrade, on this website or on WhatsApp. WakaTrade is run by {COMPANY}. By using WakaTrade you agree to these terms and to our <Link to="/privacy" className="underline">Privacy policy</Link>.</p>
        </>}
      sections={[
      {
        id: 'what',
        heading: 'What WakaTrade is',
        body: <p>WakaTrade is a marketplace. Independent sellers list and sell their own products; WakaTrade provides the shop, takes payment on the seller’s behalf, and pays the seller after deducting its commission. When you buy, your contract for the goods is with the seller. We check each seller and each new listing before it goes live, but sellers remain responsible for their products, descriptions and delivery.</p>
      },
      {
        id: 'accounts',
        heading: 'Your account',
        body: <ul>
            <li>You must be 18 or older and give accurate details.</li>
            <li>Shoppers sign in with a code sent to their email; sellers sign in to Seller Centre with an email and password. Keep these to yourself; you’re responsible for what happens on your account.</li>
            <li>We may suspend or close accounts used for fraud, abuse or breaking these terms.</li>
          </ul>
      },
      {
        id: 'orders',
        heading: 'Orders and payment',
        body: <ul>
            <li>Prices and delivery fees are set by sellers and shown before you pay. Your total is confirmed at checkout; if a price changes before you pay, we ask you to confirm the new total.</li>
            <li>You pay through Paystack by card, bank transfer or USSD. When you place an order we hold the items for you while you pay (usually 30 minutes, or 60 for bank transfer). If you don’t pay in time, the order lapses and the items go back on sale.</li>
            <li>Your order is placed with each seller separately. A seller must accept your order within a few hours of payment. If they decline it or don’t respond in time, that part of the order is cancelled and refunded automatically.</li>
          </ul>
      },
      {
        id: 'delivery',
        heading: 'Delivery and pickup',
        body: <p>Sellers deliver, or offer pickup, themselves. Delivery times shown are the seller’s estimate. You’ll get updates when your order is accepted, dispatched and delivered. Please give a delivery address and phone number where you can be reached.</p>
      },
      {
        id: 'refunds',
        heading: 'Refunds and problems with an order',
        body: <>
            <ul>
              <li>If a seller cancels or doesn’t accept your order, you get back everything you paid for that part of the order, including delivery, to your original payment method. Banks can take a few working days to show it.</li>
              <li>If you were charged twice, or paid after the items sold out, we refund you automatically.</li>
              <li>If something you received is wrong, damaged or missing, message the seller from your order page, or contact us at {mail} with your order number. We’ll work with you and the seller to put it right.</li>
            </ul>
          </>
      },
      {
        id: 'sellers',
        heading: 'Rules for sellers',
        body: <ul>
            <li>Sell only genuine goods you have the right to sell, described honestly with your own photos, at the price shown. No illegal, counterfeit, dangerous or restricted items.</li>
            <li>Accept or reject paid orders within the time shown in the Seller Centre, deliver as promised, and keep order status up to date.</li>
            <li>Use customers’ details only to fulfil their orders. Don’t ask customers to pay you outside WakaTrade.</li>
            <li>WakaTrade deducts its commission from each sale; the rate applied is shown on each order in your Finance page. Promotions you run are paid for by your store.</li>
            <li>We may remove listings, withhold payouts while we investigate, or suspend stores that break these rules.</li>
          </ul>
      },
      {
        id: 'reviews',
        heading: 'Reviews and messages',
        body: <p>Only customers who received an item can review it. Reviews and messages must be honest and must not be abusive, misleading or include other people’s personal details. We may hide content that breaks these rules.</p>
      },
      {
        id: 'liability',
        heading: 'Our responsibility',
        body: <p>We work hard to keep WakaTrade available and accurate, but we can’t promise it will always be uninterrupted or error-free. Sellers are responsible for the goods they sell. Nothing in these terms limits rights you have under Nigerian consumer protection law, including under the Federal Competition and Consumer Protection Act 2018.</p>
      },
      {
        id: 'law',
        heading: 'Changes and governing law',
        body: <p>We may update these terms; we’ll change the date at the top, and tell you about important changes. These terms are governed by the laws of the Federal Republic of Nigeria. If you have a complaint, contact us first at {mail} and we’ll try to resolve it.</p>
      }]
      } />);

}
