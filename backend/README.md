# WakaTrade API

NestJS + TypeScript, PostgreSQL (Prisma) and Redis. Serves the web storefront, Seller Centre, admin portal and the WhatsApp shopping assistant from one backend (PRD §17).

## Run locally

Requires Docker and Node 20+.

```bash
cp .env.example .env     # local settings; never commit .env
npm install
npm run db:up            # Postgres on 127.0.0.1:5440, Redis on 127.0.0.1:6390
npm run db:migrate       # apply migrations
npm run db:seed          # sample marketplace (resets all data; local only)
npm run start:dev        # API on http://127.0.0.1:4000/api/v1
```

Check it: `curl http://127.0.0.1:4000/api/v1/health`

## Web app

The storefront, Seller Centre and admin portal in `../new-ui` use this API through the Vite dev proxy (`/api`). See `../new-ui/README.md`.

## Tests

```bash
npm run test:e2e         # needs the seeded database
```

## Conventions

- **Base path:** `/api/v1`.
- **Money:** stored as `BigInt` kobo; API fields end in `Kobo` and are integers (₦1 = 100 kobo).
- **Status fields:** payment, fulfilment and delivery are separate (PRD §10.2).
- **Integrity in the database:** stock can't go negative, order totals must add up, one pending revision per product, and the audit log and ledger are append-only (see `prisma/migrations/*_integrity_checks`).
- **Validation:** request bodies and queries are validated; unknown fields are rejected.

## Endpoints so far

| Method | Path | Notes |
|---|---|---|
| GET | `/health` | Database and Redis status |
| GET | `/categories` | Display order |
| GET | `/products` | `q`, `category` (slug), `store` (slug), `sort` (`popular`, `price-asc`, `price-desc`, `newest`), `page`, `pageSize` ≤ 48, `minPriceKobo`, `maxPriceKobo`, `inStock=true`, `deliversTo` (state). Words also match local terms and synonyms (“earpiece” → earbuds, “minerals” → soda; `src/catalogue/synonyms.ts`). Published listings from approved merchants only; out-of-stock last |
| GET | `/products/:id` | Live content only; pending edits are never exposed |
| GET | `/stores/:slug` | Store details, pickup and delivery rates |
| GET | `/stores/:slug/products` | Same filters as `/products` |
| POST | `/auth/whatsapp` | Customer “Continue with WhatsApp”: returns `attemptId`, one-time `token` and a `wa.me` link (5-minute expiry) |
| GET | `/auth/whatsapp/:attemptId` | Browser polls: `pending` → `awaiting_confirmation` → `confirmed` (sets the session cookie once) / `denied` / `expired` |
| POST | `/auth/sms` | SMS fallback: send a 6-digit code (3 per number per 15 min) |
| POST | `/auth/sms/verify` | Check the code (5 tries, single use) and sign in |
| POST | `/auth/login` | Merchant/staff email + password |
| GET | `/auth/me` | Signed-in user, roles and stores (the profile itself; sign-in endpoints return `{ user }`) |
| POST | `/auth/logout` | Ends the session |
| GET/POST | `/webhooks/whatsapp` | Meta subscription handshake / inbound messages (HMAC-SHA256 signature required) |
| GET | `/cart` | Cart grouped by store; each line re-checked live (`unavailable`, `out_of_stock`, `reduced`, `price` issues). Guests get a `wt_cart` cookie; it merges into the account on sign-in |
| POST | `/cart/items` | `{ variantId, qty }` — rejected beyond available stock |
| PATCH / DELETE | `/cart/items/:variantId` | Change quantity / remove |
| POST | `/cart/accept-changes` | Customer accepts new prices and quantities |
| POST | `/checkout/quote` | `{ state, methods? }` — delivery or pickup per store, fees, totals, `problems`, `canPlaceOrder` |
| POST | `/checkout/orders` | Customer only. `{ idempotencyKey, contactName, address, methods?, paymentMethod, whatsappUpdates, expectedTotalKobo }`. Reserves stock in one transaction; 409 `CART_CHANGED` / `TOTAL_CHANGED` / `OUT_OF_STOCK`, 422 `DELIVERY_UNAVAILABLE` / `ADDRESS_REQUIRED` |
| GET | `/orders`, `/orders/:ref` | The customer's own orders (others' refs return 404), with reject/cancel reasons and refunds per sub-order |
| POST | `/orders/:ref/payments` | Customer starts a payment → `{ reference, authorizationUrl, amountKobo, expiresAt }` (Paystack checkout, or the sandbox page) |
| POST | `/orders/:ref/payments/verify` | After the redirect back: asks the provider directly; never trusts the redirect |
| POST | `/webhooks/payments/:provider` | Provider webhooks (`paystack`: `x-paystack-signature`, HMAC-SHA512) |
| GET | `/merchant/orders` | Merchant only. `tab` (`action`, `active`, `done`, `closed`) or `status` (comma-separated fulfilment statuses), `q` (order ref or customer name), `page`, `pageSize` ≤ 50, `store` (slug; needed only for members of several stores). Returns `counts` per tab and `statusCounts`; rows include an item summary |
| GET | `/merchant/finance` | Merchant only. `days` (default 90), `store`. The store's ledger entries, balances by status (`pendingKobo`, `readyKobo`, `paidOutKobo`) and payouts |
| GET | `/merchant/orders/:subRef` | One sub-order (e.g. `WT-261108-K7Q2M9-A`) with items, commission, net, refund, `actions` allowed now and history |
| POST | `/merchant/orders/:subRef/accept` | Before `acceptBy`; reveals the customer's phone and address |
| POST | `/merchant/orders/:subRef/reject` | `{ reason: out_of_stock \| cannot_deliver \| pricing_error \| other, note? }` (note required for `other`) |
| POST | `/merchant/orders/:subRef/prepare`, `/ready` | `ready` is pickup orders only |
| POST | `/merchant/orders/:subRef/dispatch` | Delivery orders: `{ courier, contact?, trackingRef? }` |
| POST | `/merchant/orders/:subRef/deliver` | Delivered or collected; `{ note? }` |
| POST | `/merchant/orders/:subRef/failed-attempt`, `/retry-delivery` | Delivery exceptions |
| GET | `/merchant/products` | Merchant only. `status`, `q` (name or SKU), `page`, `pageSize` ≤ 50, `store`. Full listing views (variants, stock, pending revision); counts per status |
| POST | `/merchant/products` | Create: `{ name, description?, category? (slug), images[], variants[{ name?, sku, priceKobo, stock? }], lowStockAt?, submit? }`. Drafts need a name and each SKU and price; `submit: true` runs the full checks (400 `VALIDATION` with `errors` per field, e.g. `variants[0].sku`) |
| GET | `/merchant/products/:id` | Live content and stock, `pendingRevision`, `revisionRejection`, `moderationNote` |
| PUT | `/merchant/products/:id` | Save the whole form. Variants carry `id` (omit for new) and `stock` + `stockSeen` (only the difference is applied, so sales made while editing are kept). Live listings: stock and `lowStockAt` now, content as a pending revision |
| POST | `/merchant/products/:id/stock` | `{ adjustments: [{ variantId, delta }] }` — never below zero (409 `STOCK_CHANGED`) |
| POST | `/merchant/products/:id/submit`, `/revision/withdraw`, `/archive`, `/restore` | Restore returns the listing to draft |
| GET | `/admin/moderation` | Admin only. Review queue, oldest first: `kind` `new` (first review) or `edit` (change to a live listing, with what changed) |
| GET | `/admin/moderation/products/:id` | Listing, proposed changes with a diff, `review.version`, audit history |
| POST | `/admin/moderation/products/:id/approve`, `/reject` | `{ version }` (+ `note` to reject). 409 `CHANGED_SINCE_REVIEW` if the merchant edited after the review opened. Audited; the merchant is told on WhatsApp |
| POST | `/admin/moderation/products/:id/remove` | `{ note }` — take a live listing down (it becomes rejected). Audited |
| GET | `/admin/audit` | `targetType`, `targetId` — the append-only audit log |
| GET | `/admin/refunds` | Admin only. Refunds not yet succeeded (or `?status=`) |
| POST | `/admin/refunds/:id/retry` | `{ note }` — resend a `NEEDS_REVIEW`/`FAILED` refund after checking the provider dashboard. Audited |
| POST | `/admin/refunds/:id/link` | `{ providerRef, note }` — attach a refund the provider did create; then verified with the provider. Audited |
| POST | `/admin/refunds/:id/send-now` | `{ note }` — skip the late-payment grace period. Audited |
| POST | `/auth/email/code` | Signed in. `{ email }` — 6-digit code (15 min, single use, 5 tries) proving the user receives mail there. 409 `EMAIL_IN_USE` if another account has it |
| POST | `/auth/password/forgot` | `{ email }` — emails a reset code to merchant/staff accounts; same answer whether or not the address exists |
| POST | `/auth/password/reset` | `{ email, code, password }` (≥ 10 characters) — sets the password, signs out every session, emails a notice. Audited |
| POST | `/merchant/applications` | Signed-in customer with a verified phone. Business details, `email` + `emailCode`, `password` → store `PENDING_VERIFICATION`, owner gets the MERCHANT role. Drafts allowed; submitting listings waits for approval |
| GET | `/merchant/applications/mine` | The user's store application(s) and status |
| GET | `/merchant/overview` | `?period=today|7d|30d` — attention counts, sales vs previous period, daily sales, top products, low stock, balances, recent orders (Lagos days; paid, non-rejected sales) |
| GET | `/merchant/customers` | `?q=&sort=recent|spend|orders&page=` — people who paid this store: orders and spend (rejected/cancelled excluded), first/last order, WhatsApp orders, summary (repeat rate, new in 30 days). Phone only after the store accepted one of their orders; never the street address |
| GET | `/merchant/customers/:id` | One customer's history with this store (`history`), favourite products. 404 if they never paid this store |
| GET | `/merchant/shipments` | `?tab=dispatch|transit|problems|pickup|delivered&q=` — paid, accepted sub-orders by delivery stage with counts, courier, tracking, days waiting, failed attempts, next actions (use the `/merchant/orders/:ref/*` endpoints); courier performance over 90 days |
| GET | `/merchant/notifications` | `?unread=true&before=` — this person's notifications for the store, newest first, with `unread` count and `nextBefore` for older pages. Created on new paid orders, acceptance reminders and timeouts, low stock after a sale (once a day per item), listing decisions, store approval, payout changes and new team members (the last two owners only) |
| GET | `/merchant/notifications/unread-count` | For the header bell |
| POST | `/merchant/notifications/:id/read`, `/merchant/notifications/read-all` | Own notifications only |
| GET | `/merchant/messages`, `/merchant/messages/unread-count` | Conversations with customers (one per sub-order), unread counts |
| GET/POST | `/merchant/messages/orders/:subRef` | Read (marks read) / reply `{ text }`. The reply reaches the customer on WhatsApp from the WakaTrade number with a Reply button. Paid orders only; 404 for other stores' orders |
| GET/POST | `/orders/:ref/messages` | Customer: threads per store on their own order; send `{ subRef, text }` (paid orders only). The store's team is alerted at most every 30 minutes per conversation |
| GET | `/merchant/analytics` | `?from=YYYY-MM-DD&to=YYYY-MM-DD` (Lagos days, ≤ 366) — sales, commission, delivery fees, earnings vs the period before; series by day/week/month; products, states, channels, payment methods; new vs returning customers; acceptance, rejections, missed deadlines, delivery time, failed attempts |
| GET | `/merchant/analytics/export.csv` | Same range — one row per order line (all paid orders, with status), Excel-safe (BOM, formula cells neutralised) |
| GET | `/products/:id/reviews` | Public. Published reviews (first name + initial), average, 1–5 breakdown, store replies. `/products` and `/products/:id` include `rating` |
| GET/PUT | `/orders/:ref/reviews` | Customer. What they can rate; `PUT { subRef, productId, rating 1–5, body? }` creates or edits — only after delivery, within 60 days, one per product per sub-order |
| GET | `/merchant/reviews` | `?filter=all|unreplied|low` — the store's reviews with summary; `PUT /:id/reply { text }` (customer told on WhatsApp the first time), `POST /:id/report { reason }` |
| GET/POST | `/admin/reviews`, `/admin/reviews/:id/moderate` | Admin. Reported reviews; `{ action: hide|restore|dismiss, note }`. Hidden reviews aren't shown or counted. Audited |
| GET/POST/PATCH | `/merchant/promotions`, `/merchant/promotions/:id` | Store-funded discounts: `PERCENT` (optional cap), `FIXED`, `FREE_DELIVERY`; a code (unique, upper case) or automatic; min spend, dates, total and per-customer limits. Owners create/pause; list includes paid-order results. Audited |
| GET | `/stores/:slug/promotions` | Public. The store's live automatic offers (codes are never listed) |
| GET | `/merchant/support/facts` | Live settings the Seller Centre help guides quote (acceptance window, reminder, payment holds, support hours) |
| GET/POST | `/merchant/support/cases`, `/merchant/support/cases/:ref` | Seller Centre → Help. Any team member opens a case `{ topic, subject, body, orderRef? }` (their own order only), replies (`POST /:ref/messages`, reopens a solved case) or marks it solved (`POST /:ref/resolve`). At most 10 unresolved and 10 new a day per store; other stores' cases are 404 |
| GET/POST | `/admin/support/cases`, `/:ref`, `/:ref/reply`, `/:ref/resolve` | Admin/support. `?status=OPEN|ANSWERED|RESOLVED|ALL` with counts, longest-waiting first. Replies notify the store in-app and email the person who opened it; resolving needs a note. Audited. New cases and store replies are emailed to `SUPPORT_EMAIL` if set |
| GET/POST | `/admin/team`, `/admin/team/invites`, `/invites/:id/revoke`, `/members/:userId/role`, `/members/:userId/remove` | Admin only. WakaTrade's own staff: ADMIN (everything) or SUPPORT (support pages only). Invite by email (link valid 7 days); changing or removing someone signs them out; nobody changes their own access; at least one ADMIN always remains. Audited |
| GET/POST | `/platform-invites/:token`, `/platform-invites/:token/accept` | Public. The invitation link: new people choose a password, existing accounts confirm theirs |
| POST | `/merchant/uploads/images` | Store team. Multipart field `file`, at most 5 MB; the type is read from the bytes (JPG, PNG or WebP only). Stored on Publitio (signed on the server; the secret never reaches the browser) when `PUBLITIO_API_KEY`/`PUBLITIO_API_SECRET` are set, else in `UPLOAD_DIR` in development/test. Recorded per store; listings accept only bundled sample images or their own store's uploads. 300 a day per store |
| GET | `/files/:name` | Development/test only: serves locally stored uploads |
| GET | `/site` | Public. The WakaTrade WhatsApp number, a ready `wa.me` link, and the default commission rate (for the seller landing page); cached 5 minutes |
| POST | `/auth/email/start`, `/auth/email/verify` | Customers sign in or up on the website with an email and a 6-digit code each time (no password; a new email creates an account). Blocked accounts refused |
| POST | `/merchant/signup/code`, `/merchant/signup` | Public seller sign-up with email only (no phone): a code to the address, then business details and a Seller Centre password; creates the account and store (pending review) and signs the owner in. Emails already used by a seller, staff or password account are refused |
| — | `/checkout/orders` | Takes `contactPhone` (any Nigerian format) for delivery; required unless the account has a phone. Store alerts go by WhatsApp to members with a phone, otherwise by email |
| GET | `/stores/:slug` | Public store page data, now with `sells`, `since`, `listings` and `rating` (average and count of published reviews) |
| POST | `/orders/:ref/cancel` | Customer. `{ subRef }`: cancel a store's part of a paid order while it's still waiting for the store; full refund, stock back, no commission, store told |
| GET/POST | `/support/cases`, `/:ref`, `/:ref/messages` | Customer. “Get help with this order”: `{ orderRef, problem, body }` opens a case (their own orders only; up to 5 open) shown in Admin → Support; replies by email with a link to `/help/:ref` |
| GET | `/merchant/settings/setup` | Store team. New-store checklist: approved, first product, delivery or pickup, payout account, a live product |
| GET | `/admin/orders`, `/admin/orders/:ref` | Admin/support. Search by order or sub-order ref, customer name, phone (any Nigerian format) or email; filter by payment status; 50 a page. Detail: sub-orders, items, payment attempts, matching Paystack webhooks, status timeline, ledger, customer (incl. blocked) |
| GET | `/admin/payments` | Admin. Payment attempts by status (or `PROBLEMS`: late payments to check), counts, and webhooks that failed processing |
| GET/POST | `/admin/customers`, `/:id`, `/:id/block`, `/:id/unblock` | Admin. Look up customers; block with a reason (signed out everywhere; sign-in, ordering and WhatsApp shopping refused with `ACCOUNT_BLOCKED`); staff accounts can't be blocked here. Audited |
| POST | `/admin/merchants/:id/suspend`, `/:id/reinstate` | Admin. Suspending hides the store's listings and stops new orders (paid orders stay to fulfil); owners told in-app, by email and WhatsApp. Audited |
| GET/POST | `/admin/commission`, `/admin/commission/rules`, `/rules/:id/remove` | Admin. Default rate plus category and store overrides (store beats category beats default), 0–50% to 0.01%, effective now or on a date up to a year ahead; a new change replaces any scheduled one and ends the current rule; notes required, audited. Orders keep the rate they were placed at |
| GET | `/merchant/commission` | Store team. The rate that applies to the store now, and categories that differ |
| GET/POST | `/admin/payouts`, `/:id`, `/prepare`, `/approve`, `/:id/hold` | Admin. Weekly payouts: sales become payable 3 days after delivery (corrections at once); payouts are prepared every Monday from 08:00 Lagos (or on demand), one per store from ₦1,000, skipping suspended stores and stores without a verified account; an admin approves; Paystack Transfers sends to the store's recipient; only Paystack's answer (webhook `transfer.*`, re-verified, or the hourly check) marks it paid. Failed or bank-returned payouts put the money back in the balance. Audited |
| POST | `/dev/payments/sandbox/transfers/:reference` | Development only: settle a sandbox transfer (`success`, `failed`, `reversed`) and deliver its signed webhook |

**Before the first real payout (Paystack dashboard):** enable Transfers on the live account, turn off “Confirm transfers with OTP” (Settings → Preferences) so the API can send, add `transfer.*` events to the webhook, and keep the Paystack balance funded to cover each run.

**Unused upload cleanup** (hourly, `BACKGROUND_JOBS=on`): uploads older than 24 hours that no product photo, pending listing edit or past order refers to are retired (no longer usable in listings) and then deleted from Publitio or the local folder, retrying up to 5 times. Product saves hold `FOR SHARE` on the uploads they use and the cleanup takes rows with `FOR UPDATE SKIP LOCKED` and re-checks after locking, so a photo is never removed while it's being saved.
| — | `/checkout/quote`, `/checkout/orders` | Take `promoCode`. One promotion per store, whichever saves more; the discount is split across lines (commission on the discounted line), the ledger SALE and refunds are net of it, and a use is claimed under a row lock in the order transaction and given back if the unpaid order expires. The WhatsApp `prepare_checkout` tool takes `promo_code` |
| GET | `/merchant/settings` | Store profile, delivery rates and pickup, team and pending invites, payout account (masked). Any team member |
| PUT | `/merchant/settings/profile`, `/delivery` | Owners only (403 `OWNER_ONLY`). Delivery replaces all rates (≤ ₦50,000 each, no duplicate states; delivery or pickup required). Audited |
| POST | `/merchant/settings/team/invites` | Owners. `{ name, email }` — emails a 7-day link; `DELETE …/invites/:id` withdraws; `DELETE …/members/:userId` removes staff and signs them out. Audited |
| GET/POST | `/staff-invites/:token`, `/staff-invites/:token/accept` | Public. Open an invitation; accept with a new password (or the existing one). 410 once used, withdrawn or expired |
| GET | `/merchant/settings/payout/banks` | Banks from Paystack (sandbox: a fixed list) |
| POST/PUT | `/merchant/settings/payout/resolve`, `/merchant/settings/payout` | Owners. `{ bankCode, accountNumber }` — name from Paystack account resolve; saving alerts every owner by email and WhatsApp. Audited |
| GET | `/admin/merchants` | Admin. `?status=` (`PENDING_VERIFICATION` oldest first), with counts per status |
| GET | `/admin/merchants/:id` | Application details, owner and team with verified phone/email |
| POST | `/admin/merchants/:id/approve` | `{ note? }`; `/reject` needs `{ reason }`. Audited; the owner is told by email and WhatsApp. 409 if already decided |
| GET | `/admin/support/handovers` | Admin or support. Chats the assistant passed to a person (`?status=OPEN` default, or `RESOLVED`) |
| GET | `/admin/support/handovers/:id` | Reason, summary, recent orders and the chat (last 24 h before the handover onwards) |
| POST | `/admin/support/handovers/:id/reply` | `{ text }` — message the customer on WhatsApp. Audited |
| POST | `/admin/support/handovers/:id/resolve` | `{ note }` — close it; the assistant answers this number again. Audited |

### Payments (Paystack)

- `PAYMENT_PROVIDER=paystack` with `PAYSTACK_SECRET_KEY` uses the real API; `sandbox` (default locally) imitates it: a hosted page at `/dev/payments/sandbox/:reference` and webhooks signed the same way. Sandbox is refused in production.
- An order is **paid only after a server-to-server verify** reports success for the exact amount in NGN. A mismatch is logged as a reconciliation exception and the order stays unpaid.
- Webhooks are signature-checked and recorded by event id: a processed event is never applied twice; a failed one is reprocessed on Paystack's retry.
- On payment, in one transaction: holds become permanent, the order becomes `PAID`, each merchant gets an acceptance deadline (`ACCEPT_WINDOW_HOURS`, default 4), ledger `SALE` and `COMMISSION` entries are written, and sold counts go up. The customer gets a WhatsApp confirmation if they opted in.
- **Late payments** (after the hold expired): stock is re-reserved if still available and the order proceeds; otherwise it goes to `LATE_PAYMENT_REVIEW` for refund. A second successful payment on a paid order is flagged for refund.
- Phone-only customers are sent to Paystack as `<phone>@PAYMENT_EMAIL_DOMAIN`; use a domain you control.

### Listings and moderation (PRD §8.3, §9)

- **Lifecycle:** draft → pending review → published; rejected listings are fixed and resubmitted; archive and restore (to draft) at any time. Only verified stores can submit (409 `STORE_NOT_APPROVED`); unverified stores can keep drafts.
- **Live listings stay visible while edited:** stock and the low-stock level apply immediately. Content (title, description, category, images, variant names, SKUs, prices, added or removed variants) goes into one pending revision that customers don't see. Saving identical content doesn't create new review work; reverting every change withdraws the revision.
- **Approval** replaces the live content but keeps live stock; new variants open with the stock given in the revision. Removed variants are archived (orders refer to them) and their SKU is freed for reuse. **Rejecting an edit** leaves the live listing untouched and shows the merchant the note.
- **Moderators approve what they saw:** every decision carries the reviewed `version`.
- **SKUs** are unique per store (also enforced by the database).
- **Images** are URLs for now (`/file.jpg` or `https://…`); uploads come with a storage provider.

### Merchant fulfilment

- **Visibility:** a store sees only its own sub-orders, and only once paid. Other stores' refs return 404. Before acceptance (and after rejection or cancellation) the customer's phone is masked and the address and instructions are hidden (PRD §20).
- **Transitions** are checked against one table (`src/fulfilment/transitions.ts`): accept → preparing → dispatched → delivered for delivery, accept → preparing → ready → collected for pickup. Out-of-order steps get 409 `INVALID_TRANSITION`, the other method's steps 422 `WRONG_METHOD`. Repeating the last step returns 200 and changes nothing. Every change is an `OrderEvent` with actor and note.
- **Acceptance deadline** (`ACCEPT_WINDOW_HOURS`): a background sweep reminds the store `ACCEPT_REMINDER_MINUTES` before it (once) and cancels unaccepted sub-orders with `merchant_timeout`. After the deadline the merchant gets 409 `ACCEPT_WINDOW_CLOSED`. Accept and timeout lock the same rows, so exactly one wins.
- **Rejection or timeout**, in one transaction, touches only that sub-order: stock is released (not for `out_of_stock` rejections, so it isn't sold again), sold counts go back, `REFUND` and `COMMISSION_REVERSAL` ledger entries cancel the sale (originals are kept), and a `Refund` record is created for items + delivery fee − discount. The order stays `PAID`; refunds in progress live on `Refund` records (PRD §10.2).
- **WhatsApp updates:** stores get new-order alerts, reminders and timeout notices; customers who opted in hear about acceptance, ready-for-pickup, dispatch (courier, tracking), delivery, failed attempts and refunds. Sending is best effort and never blocks an order change.
- Late payments with no stock and duplicate payments also create a `Refund`.

### Refunds (Paystack `POST /refund`)

- A background sweep sends due refunds against the original transaction. Each refund is claimed with a conditional update first, so it is sent once even with several API instances.
- **Done only when the provider confirms**: refund webhooks (`refund.*`) are signature-checked and only prompt a server-to-server check (`GET /refund/:id`); if no webhook arrives, the sweep asks after 10 minutes. The amount must match.
- **Refused by the provider** (4xx): retried with backoff (1, 2, 4, 8 minutes), then `FAILED` after 5 attempts and the customer is told the team is on it.
- **No clear answer** (timeout, network, 5xx — it may have gone through): `NEEDS_REVIEW`, never resent automatically. An admin checks the dashboard and either retries or links the provider's refund id.
- Refunds against a payment can never add up to more than it.
- **Order payment status** follows completed refunds: `PARTIALLY_REFUNDED`, then `REFUNDED` when everything is back. A refunded duplicate charge doesn't change the order.
- **Late-payment refunds** wait `LATE_REFUND_DELAY_MINUTES` (default 30) so support can resolve them first (PRD §10.3).
- `feeBearer` is recorded on each refund (default `platform`) pending the commercial decision (§25).
- Local sandbox: `POST /dev/payments/sandbox/refunds/:id { "outcome": "processed" | "failed" }` completes a refund and sends its webhook.

### Background jobs

Payment-hold expiry, acceptance deadlines and refunds run every 30 s in each API instance (`BACKGROUND_JOBS=on`, the default). They're off under `NODE_ENV=test`; tests call them directly. Stop a running dev server before `npm run test:e2e`: they share the database.

### Checkout rules

- **Stock** is reserved when the order is created (PRD §10.3) by an atomic conditional update; the database also forbids negative stock. Holds last 30 minutes for card/USSD and 60 for transfer.
- **Expired holds** are released by a background sweep every 30 s (`FOR UPDATE SKIP LOCKED`, safe with several API instances); the order becomes `PAYMENT_FAILED`.
- **Idempotency:** resending the same `idempotencyKey` returns the original order (200) instead of creating another.
- **Explicit confirmation:** the order is refused with `TOTAL_CHANGED` and a fresh quote unless `expectedTotalKobo` matches what the server calculates.
- **Snapshots:** each order item stores its price, SKU and commission rate at order time; commission is never shown to customers.

### Email (`src/messaging/email.service.ts`)

`EMAIL_MODE=simulated` (default outside production) stores emails in the `Message` table instead of sending; `GET /dev/email/messages?email=` reads them (not registered in production). `EMAIL_MODE=resend` sends through Resend with `RESEND_API_KEY` and `EMAIL_FROM`. Resend's test sender `onboarding@resend.dev` only delivers to your own Resend account address; verify a domain in Resend to email anyone. `SUPPORT_EMAIL` (optional) receives new seller support cases and store replies.

### Sessions

Staff areas (routes whose roles don't include `CUSTOMER`) need a staff sign-in (email + password, `STAFF_SESSION_HOURS`); a phone session gets 401 `STAFF_SIGN_IN_REQUIRED`, even for a merchant. Staff sign-in also needs a verified email.


Login sets an `httpOnly`, `SameSite=Lax` cookie (`wt_session`); other clients may send `Authorization: Bearer <token>`. Only a SHA-256 of the token is stored. Customers stay signed in for 30 days, staff for 12 hours.

### WhatsApp shopping assistant (PRD §7.2–7.6, `src/agent/`)

Every inbound WhatsApp message that isn't a sign-in goes to the assistant. Replies to Meta's webhook are sent after it is acknowledged, one message at a time per number.

- **Two brains, same tools.** With `ANTHROPIC_API_KEY` set (`AGENT_MODE=auto`, the default), Claude (`AGENT_MODEL`, default `claude-opus-5-5`, effort `AGENT_EFFORT=low`) chats and calls the shopping tools. Without a key, or if the API fails mid-turn, a keyword menu answers instead (`hi`, a product name, `1`, `add 2 x 3`, `cart`, `remove 1`, `checkout`, `orders`, `I have paid`, `human`). `AGENT_MODE=menu` forces the menu.
- **Facts only from tools** (`shopping-tools.ts`): search (with budget, stock and delivery-state filters), product details, categories, cart (shared with the website), checkout summary, orders, payment check, payment link, handover. Every argument is validated by the server; refusals (“Only 5 available”) go back to the model to explain.
- **Confirm & pay is deterministic** (`checkout-confirmation.service.ts`). `prepare_checkout` quotes the cart on the server and sends a summary written by code with “Confirm & pay” / “Cancel” buttons. Only the customer's tap places the order — with the exact total shown, once (idempotent), and only from the newest summary; if the cart or a price changed since, nothing is ordered. Pickup is used only when the customer chose it. The order (`channel: WHATSAPP`, WhatsApp updates on) gets a Paystack link; “paid” is only ever said after Paystack confirms.
- **Human handover** (`handover.service.ts`): on request, complaints, refunds or problems the assistant can't fix. While a handover is open the assistant stays silent in that chat (messages are still stored). Support hours Mon–Sat 8am–8pm Lagos; outside them the customer is told when a person will reply.
- **Conversation history** (`AgentConversation`) is stored exactly as exchanged with the model, append-only, with token usage for cost tracking. A new conversation starts after 12 quiet hours or when one gets long; the cart and orders carry over because they live on the server.
- **Messages to stores:** a store's message arrives with a **Reply** button; tapping it sends the customer's next WhatsApp message to that store (`cancel` stops). The assistant's `message_store` tool passes a customer's message on in their words. Neither side sees the other's phone number.
- Limits: 30 messages per number per 10 minutes; 8 model steps per message.

### WhatsApp in development (`WHATSAPP_MODE=simulated`)

Nothing is sent to Meta. Outbound WhatsApp and SMS messages are stored in the `Message` table. Two development-only endpoints (not registered in production) stand in for a phone:

```bash
# Pretend 0809 555 0123 sent a message, or tapped a button
curl -X POST localhost:4000/api/v1/dev/whatsapp/inbound -H 'Content-Type: application/json' \
  -d '{"from":"08095550123","text":"Sign me in to WakaTrade: ABCD-EFGH"}'
# Talk to the shopping assistant
curl -X POST localhost:4000/api/v1/dev/whatsapp/inbound -H 'Content-Type: application/json' \
  -d '{"from":"08095550123","text":"minerals","name":"Kemi"}'
# Tap a button (e.g. Confirm & pay) by its id
curl -X POST localhost:4000/api/v1/dev/whatsapp/inbound -H 'Content-Type: application/json' \
  -d '{"from":"08095550123","buttonId":"agent:confirm:<id from the summary>"}'
# Read what the bot sent back (newest first; limit ≤ 200)
curl 'localhost:4000/api/v1/dev/whatsapp/messages?phone=08095550123&limit=10'
```

### Development accounts

On a developer machine, after `npm run db:seed`, the sample staff accounts use the password `wakatrade-dev-2026`:
`tolu@wakatrade.example` (admin), `adaeze@gadgethub.example`, `musa@abujatech.example`, `basirat@iyabasira.example` (merchants).
