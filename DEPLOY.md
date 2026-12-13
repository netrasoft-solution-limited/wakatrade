# Deploying the WakaTrade test site (free)

This puts the marketplace online for the team to try. Payments run in the Paystack **sandbox** (no real money), WhatsApp is **simulated** (nothing goes to Meta), and the sign-in screens show test helpers. It is not for real customers.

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
   - `ANTHROPIC_API_KEY`: leave empty for now; the assistant uses the menu bot.
3. The Blueprint also creates the free Redis store and connects it. The first deploy builds, sets up the database tables, loads the sample marketplace (only when the database is empty), and starts.
4. Note the service address, e.g. `https://wakatrade-api.onrender.com`. If Render gave it a different name, change the `/api` rewrite in `new-ui/vercel.json` to match and push.
5. Check it: open `https://<your-api>.onrender.com/api/v1/health` and you should see `ok`.

## 3. Vercel (website)
1. **Add New → Project** → import `wakatrade` from GitHub.
2. Set **Root Directory** to `new-ui`. The framework (Vite) and build settings come from `new-ui/vercel.json`.
3. Under **Environment Variables**, add `VITE_DEV_TOOLS` = `true` to show the test helpers.
4. Deploy, then copy the site address and put it in Render's `WEB_URL`, `PUBLIC_API_URL` and `CORS_ORIGINS` if it differs from what you entered. Render redeploys by itself.

The website sends every `/api/...` request through Vercel to Render, so the browser sees one address and the sign-in cookies work.

## Email (Resend)
The test site starts with `EMAIL_MODE=simulated`: emails aren't sent, and the sign-up and reset screens show "Fill code (test site)". To send real emails:
1. In Resend, create an API key, and verify a domain you own (**Domains → Add domain**, then add the DNS records it shows). Without a domain, Resend only delivers to your own Resend account email.
2. In Render (**wakatrade-api → Environment**), set `EMAIL_MODE` = `resend`, `RESEND_API_KEY` = your key, `EMAIL_FROM` = `WakaTrade <no-reply@wakatrade.netrasoft.co>` (the domain verified in Resend).

## Trying it
- **Customers:** "Continue with WhatsApp" shows a WhatsApp simulator. Or use the SMS code and tap "Fill code".
- **Merchants:** apply at `/sell` (phone, then email code, then admin approval at `/admin/merchants`).
- **Staff** at `/staff/login`, password `wakatrade-dev-2026`: tolu@wakatrade.example (admin), basirat@iyabasira.example or adaeze@gadgethub.example (merchants).
- **Payments:** the sandbox page has "Approve payment" and "Decline" buttons.
- **WhatsApp assistant:** `POST /api/v1/dev/whatsapp/inbound` (see `backend/README.md`).

## Updating
Push to `main`; Render and Vercel redeploy automatically. New database migrations are applied on start.

## Before real customers (not free)
- Move the API to an always-on plan, so it doesn't sleep and miss payment or WhatsApp webhooks on time.
- Set `NODE_ENV=production` with live Paystack keys, Meta WhatsApp Cloud API credentials and an SMS provider. The API refuses to start in production with sandbox or simulated settings, and the test helpers stop working.
- Remove `VITE_DEV_TOOLS` from Vercel.
- Use a fresh database with no sample data. The seed refuses to run in production.
