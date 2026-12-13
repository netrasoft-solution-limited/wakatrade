# Deploying the WakaTrade test site (free)

This puts the marketplace online for the team to try. Payments run in the Paystack **sandbox** (no real money), WhatsApp is **simulated** (nothing goes to Meta), It is not for real customers yet.

| Part | Service | Free plan limits worth knowing |
|---|---|---|
| Website | **Vercel** (project root `new-ui/`) | None that matter here |
| API | **Render** (`render.yaml`, root `backend/`) | Sleeps after ~15 min idle; the next visit takes about a minute to wake it |
| Database | **Neon** Postgres | 0.5 GB |
| Redis | **Render Key Value** (in `render.yaml`) | 25 MB, in memory; only short-lived data lives there |

Everything deploys from GitHub: `netrasoft-solution-limited/wakatrade`.

## 1. Neon (database)
1. Create a project called `wakatrade`, region **Europe (Frankfurt)** to sit next to the Render API.
2. Open **Connect** and copy the connection string. Prefer **Connection pooling off** (the direct connection). A pooled (`-pooler`) string also works: the start script skips Prisma's migration lock, which pooled connections can leave stuck, since only one API instance runs. It looks like `postgresql://…@ep-….eu-central-1.aws.neon.tech/neondb?sslmode=require`.

## 2. Render (API and Redis)
1. Click **New → Blueprint**, choose the `wakatrade` repository (give Render access to the `netrasoft-solution-limited` organisation if asked), and click Apply.
2. Render asks for the values marked `sync: false`:
   - `DATABASE_URL`: the Neon string from step 1.
   - `WEB_URL`, `PUBLIC_API_URL`, `CORS_ORIGINS`: the site's address. Live: `https://wakatrade.netrasoft.co` (custom domain). `CORS_ORIGINS` can list several, comma-separated, e.g. `https://wakatrade.netrasoft.co,https://wakatrade.vercel.app`.
   - `ADMIN_EMAIL`: your email. On start, this account is made an admin (created if new); set its password with **Forgot password** at `/staff/login`.
   - `ANTHROPIC_API_KEY`: leave empty for now; the assistant uses the menu bot.
3. The Blueprint also creates the free Redis store and connects it. The first deploy builds, sets up the database tables, adds the shop categories (only when the database is empty), and starts. No sample stores, products or accounts are created (`backend/prisma/hosted-setup.ts`).
4. Note the service address, e.g. `https://wakatrade-api.onrender.com`. If Render gave it a different name, change the `/api` rewrite in `new-ui/vercel.json` to match and push.
5. Check it: open `https://<your-api>.onrender.com/api/v1/health` and you should see `ok`.

## 3. Vercel (website)
1. **Add New → Project** → import `wakatrade` from GitHub.
2. Set **Root Directory** to `new-ui`. The framework (Vite) and build settings come from `new-ui/vercel.json`.
3. Deploy, then copy the site address and put it in Render's `WEB_URL`, `PUBLIC_API_URL` and `CORS_ORIGINS` if it differs from what you entered. Render redeploys by itself.

The website sends every `/api/...` request through Vercel to Render, so the browser sees one address and the sign-in cookies work.

## Email (Resend)
Sign-in and sign-up codes go by email, so a hosted site needs real email. With `EMAIL_MODE=simulated` nothing is sent and nobody can sign in. To send real emails:
1. In Resend, create an API key, and verify a domain you own (**Domains → Add domain**, then add the DNS records it shows). Without a domain, Resend only delivers to your own Resend account email.
2. In Render (**wakatrade-api → Environment**), set `EMAIL_MODE` = `resend`, `RESEND_API_KEY` = your key, `EMAIL_FROM` = `WakaTrade <no-reply@wakatrade.netrasoft.co>` (the domain verified in Resend).

## Trying it
- **Customers:** sign in with an email code.
- **Sellers:** sign up at `/sell/start` (email code, then a password), then an admin approves the store at `/admin/merchants`.
- **Admins** at `/staff/login` with the `ADMIN_EMAIL` account; add more people in Admin → Team.
- **Payments:** the sandbox page has "Approve payment" and "Decline" buttons.

The developer helpers that read sent emails and WhatsApp messages (`/dev/email`, `/dev/whatsapp`) exist only on a developer's machine and in tests, never on a hosted site, because they would show anyone's sign-in codes.

Sites set up before this change had sample accounts (`*.example`) and stores (GadgetHub NG, Abuja Tech Plaza, Iya Basira Provisions). On start the API retires them: the accounts are blocked and lose their password, and the stores are suspended with their listings archived. The sample admin is kept until another admin exists.

## Updating
Push to `main`; Render and Vercel redeploy automatically. New database migrations are applied on start.

## Before real customers (not free)
- Move the API to an always-on plan, so it doesn't sleep and miss payment or WhatsApp webhooks on time.
- Set `NODE_ENV=production` with live Paystack keys, Meta WhatsApp Cloud API credentials and an SMS provider. The API refuses to start in production with sandbox or simulated settings, and the test helpers stop working.
- Use a fresh database. The sample seed (`npm run db:seed`) refuses to run on any hosted site.
