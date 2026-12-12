/**
 * Seller Centre → Help guides. Every statement matches how WakaTrade works today;
 * timings come from the server (`GET /merchant/support/facts`) so they never drift.
 * Update a guide in the same change that alters the rule it describes.
 */

export type HelpFacts = {
  acceptWindowHours: number;
  acceptReminderMinutes: number;
  holdMinutes: {CARD: number;TRANSFER: number;USSD: number;};
  supportHours: string;
};

export type HelpTopic = 'start' | 'products' | 'orders' | 'money' | 'customers' | 'team';

export const HELP_TOPICS: {id: HelpTopic;label: string;}[] = [
{ id: 'start', label: 'Getting started' },
{ id: 'products', label: 'Products' },
{ id: 'orders', label: 'Orders and delivery' },
{ id: 'money', label: 'Money' },
{ id: 'customers', label: 'Customers, reviews and promotions' },
{ id: 'team', label: 'Team and account' }];


export type Guide = {
  id: string;
  topic: HelpTopic;
  title: string;
  /** Paragraphs; a line starting with "• " is a bullet point. */
  body: string[];
  link?: {to: string;label: string;};
};

const hours = (h: number) => `${h} ${h === 1 ? 'hour' : 'hours'}`;
const minutes = (m: number) => m % 60 === 0 ? hours(m / 60) : `${m} minutes`;

export function helpGuides(f: HelpFacts): Guide[] {
  return [
  // ── Getting started ────────────────────────────────────────────────────
  {
    id: 'approval',
    topic: 'start',
    title: 'How store approval works',
    body: [
    'After you apply on the Sell on WakaTrade page, a WakaTrade admin checks your details by hand, usually within 2 working days. You’re told the result in the Seller Centre, by email and on WhatsApp.',
    'While you wait you can prepare products as drafts. You can submit them for review once your store is approved.',
    'If your application is turned down, the message says why. Fix it and contact support.']

  },
  {
    id: 'delivery-setup',
    topic: 'start',
    title: 'Set up delivery fees and pickup',
    body: [
    'In Settings → Delivery & pickup, choose each state you deliver to, with a fee (₦0 to ₦50,000) and a delivery time customers see, e.g. “1–2 days”. You can also offer free pickup from an address.',
    'You need at least one delivery state or a pickup address. Customers in a state you don’t list can only choose pickup; if you don’t offer pickup, they can’t order your items.',
    'Only the store owner can change delivery settings.'],

    link: { to: '/merchant/settings?tab=delivery', label: 'Open delivery settings' }
  },

  // ── Products ───────────────────────────────────────────────────────────
  {
    id: 'listing-review',
    topic: 'products',
    title: 'How listing review works',
    body: [
    'WakaTrade checks every new listing before customers can see it. To submit, a listing needs a category and at least one photo. You’re told when it’s approved or rejected, with the reason.',
    'Changing a live listing’s name, description, category, photos, or an option’s name, SKU or price sends just those changes for review. Customers keep seeing the current version until the change is approved; if it’s rejected, nothing changes.',
    'Stock and the low-stock alert level change straight away, with no review.',
    'Archiving takes a listing off sale. Restoring it puts it back to draft, so it’s reviewed again.'],

    link: { to: '/merchant/products', label: 'Go to products' }
  },
  {
    id: 'listing-limits',
    topic: 'products',
    title: 'Listing rules and limits',
    body: [
    '• Name: 3–120 characters. Description: 30–3,000 characters.',
    '• Photos: 1–8 per listing, JPG, PNG or WebP, no duplicates.',
    '• Options (sizes, colours…): up to 50, each with its own name, price and stock.',
    '• Price: ₦100 to ₦100,000,000.',
    '• SKU: 2–40 letters, numbers, dashes, dots or underscores, unique in your store.',
    'You get a low-stock alert in the Seller Centre (once a day per item) when stock falls to the alert level, 5 unless you change it.']

  },

  // ── Orders ─────────────────────────────────────────────────────────────
  {
    id: 'accepting',
    topic: 'orders',
    title: 'Accepting orders in time',
    body: [
    `When a customer pays, you’re alerted in the Seller Centre and on WhatsApp (for team members with a phone number). You then have ${hours(f.acceptWindowHours)} to accept or reject. We remind you ${minutes(f.acceptReminderMinutes)} before the time runs out.`,
    'If nobody accepts in time, the order is cancelled automatically, the customer is refunded in full and the items go back on sale. Missed orders count towards your store’s performance.',
    'The customer’s phone number and full address appear once you accept.'],

    link: { to: '/merchant/orders', label: 'Go to orders' }
  },
  {
    id: 'rejecting',
    topic: 'orders',
    title: 'Rejecting an order',
    body: [
    'Reject only when you can’t fulfil the order. Choose a reason: out of stock, can’t deliver to this location, pricing error, or other (with a note).',
    'The customer is refunded in full, including delivery, and you’re not charged commission on that order.',
    'If the reason is “out of stock”, the items are not put back on sale, so update your stock.',
    'After you accept, there’s no button to cancel; contact support if something goes wrong.']

  },
  {
    id: 'fulfilment',
    topic: 'orders',
    title: 'Dispatch, pickup and delivery',
    body: [
    '• Delivery: accept → (optionally) mark preparing → dispatch with the courier’s name (contact and tracking number are optional) → mark delivered.',
    '• If a delivery attempt fails, record it and retry delivery when you’re ready.',
    '• Pickup: accept → mark ready (the customer is sent the pickup address) → mark collected.',
    'Customers who chose WhatsApp updates get a message at each step.'],

    link: { to: '/merchant/shipments', label: 'Go to shipments' }
  },
  {
    id: 'payment-holds',
    topic: 'orders',
    title: 'Why stock is held before payment',
    body: [
    `When a customer places an order, the items are held for them while they pay on Paystack: ${minutes(f.holdMinutes.CARD)} for card or USSD, ${minutes(f.holdMinutes.TRANSFER)} for bank transfer. If they don’t pay in time, the items go back on sale.`,
    'You only see an order to accept once it’s paid.']

  },

  // ── Money ──────────────────────────────────────────────────────────────
  {
    id: 'commission',
    topic: 'money',
    title: 'How commission works',
    body: [
    'WakaTrade charges commission on each item sold. The rate is fixed when the customer orders, so a later rate change doesn’t affect past orders.',
    'Commission is charged on the price after your promotion discount, not on delivery fees.',
    'You can see the commission on every order in Finance and in the analytics CSV export. If an order is rejected or cancelled, the commission is reversed.'],

    link: { to: '/merchant/finance', label: 'Go to finance' }
  },
  {
    id: 'payouts',
    topic: 'money',
    title: 'Your balance and payouts',
    body: [
    'Each paid order adds the sale (items + delivery − your promotion discount) and the commission to your Finance page. A rejected or cancelled order reverses both.',
    'The store owner sets the payout bank account in Settings. We confirm the account name with the bank, and every owner is alerted by email, WhatsApp and in the Seller Centre whenever it changes.',
    'Automatic payouts aren’t switched on yet. WakaTrade will confirm your payout schedule with you before your first payout. For anything about money owed to you, open a support case under “Payments and payouts”.'],

    link: { to: '/merchant/settings?tab=payouts', label: 'Payout settings' }
  },
  {
    id: 'refunds',
    topic: 'money',
    title: 'Refunds',
    body: [
    'When you reject an order, or it’s cancelled because nobody accepted it in time, the customer gets back everything they paid for your part of the order. Refunds are sent through Paystack automatically and retried if the bank is slow.',
    'Your sale and the commission on it are reversed in Finance.']

  },

  // ── Customers ──────────────────────────────────────────────────────────
  {
    id: 'messages',
    topic: 'customers',
    title: 'Messaging customers',
    body: [
    'Messages go through the WakaTrade number, so neither you nor the customer sees the other’s phone number. Each order has its own conversation, and customers can message you once they’ve paid.',
    'Keep conversations and payments on WakaTrade: if a problem comes up later, we can only help with what happened here.'],

    link: { to: '/merchant/messages', label: 'Go to messages' }
  },
  {
    id: 'reviews',
    topic: 'customers',
    title: 'Reviews and replies',
    body: [
    'Only customers who bought an item can review it, after delivery and within 60 days. One review per item per order; they can edit it.',
    'Your reply is public on the product page. The first time you reply, the customer is told on WhatsApp.',
    'If a review is abusive, false or not about the product, report it with a reason. WakaTrade decides whether to hide it; honest bad reviews stay up.'],

    link: { to: '/merchant/reviews', label: 'Go to reviews' }
  },
  {
    id: 'promotions',
    topic: 'customers',
    title: 'Running a promotion',
    body: [
    'Promotions are discounts your store pays for: a percentage (with an optional cap), a fixed amount, or free delivery. Make it a code you share, or automatic for everyone (shown on your product pages).',
    'You can set a minimum spend, dates, a total number of uses and uses per customer. Each order gets one promotion per store, whichever saves the customer more.',
    'Only the store owner can create, pause or change promotions.'],

    link: { to: '/merchant/promotions', label: 'Go to promotions' }
  },

  // ── Team ───────────────────────────────────────────────────────────────
  {
    id: 'team',
    topic: 'team',
    title: 'Owners and staff',
    body: [
    'Staff can manage products, orders, shipments, customers, messages and reviews.',
    'Only owners can change the store profile, delivery settings, the payout account, the team and promotions.',
    'Invite people in Settings → Team. The email link works for 7 days; sending a new invite to the same address replaces the old one.'],

    link: { to: '/merchant/settings?tab=team', label: 'Go to team settings' }
  },
  {
    id: 'sign-in',
    topic: 'team',
    title: 'Signing in to the Seller Centre',
    body: [
    'Sign in with your email and password (at least 10 characters). For security you’re signed out after 12 hours.',
    'Forgot your password? Use “Forgot password?” on the sign-in page and we’ll email you a link.']

  }];

}
