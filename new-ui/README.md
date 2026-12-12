# WakaTrade web

Vite + React + TypeScript + Tailwind. One app, three surfaces (PRD §17.2):

| Path | Who | Sign-in |
|---|---|---|
| `/` storefront, `/cart`, `/checkout`, `/orders/:ref`, `/account` | Customers | Phone: “Continue with WhatsApp”, or an SMS code |
| `/merchant/*` Seller Centre: orders, products, finance | Merchants | `/staff/login` (email + password) |
| `/admin/*` moderation and audit log | WakaTrade admins | `/staff/login` |

Everything comes from the API in `../backend` (see its README). Originally generated from a Magic Patterns design.

## Run locally

Start the API first (`cd ../backend && npm run db:up && npm run start:dev`), then:

```bash
npm install
npm run dev        # http://localhost:5173
```

The dev server proxies `/api` to `http://127.0.0.1:4000` (override with `API_URL`), so the session cookie is same-origin and no CORS setup is needed.

```bash
npm run typecheck
npm run lint
npm run build      # production bundle in dist/
```

## How it talks to the API

- `src/lib/api.ts`: one `api()` helper. Errors become `ApiError` with the API's `code` (e.g. `CART_CHANGED`, `TOTAL_CHANGED`, `VALIDATION`) and per-field `fieldErrors`.
- **Money:** the API sends integer kobo (`…Kobo`); screens show naira via `naira()`.
- **The server decides:** the cart re-checks stock and prices, checkout totals come from `/checkout/quote`, and an order is placed only if the total the customer saw still matches. Payment is confirmed only by the server's check with the provider, never by the redirect. Merchant order steps, listing review and moderation outcomes are all decided by the API; the UI only shows what it allows.
- **Stores** (`src/state/`): `AuthStore` (who is signed in), `CartStore` (the server cart), `MerchantOrdersStore` (one sub-order and its actions), `MerchantProductsStore` (the merchant's listings). They convert API shapes to the screens' types.

## Development helpers

Only in `npm run dev`, never in a production build:

- **Simulated WhatsApp** on the sign-in panel: “Send the message”, then “Tap Yes” stand in for the customer's phone.
- **“Fill code (development)”** for SMS sign-in.
- Test staff accounts are listed on `/staff/login`.

The payment page in development is the API's sandbox (`/api/v1/dev/payments/sandbox/…`); “Approve payment” returns you to the order.

## Known limits

- The Seller Centre loads up to 500 listings and filters them in the browser.
- Search shows the first 48 results; there's no pagination yet.
- Product photos are image URLs; uploads need a storage provider.
- Payouts appear once settlement with Paystack is set up.
