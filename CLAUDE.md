# Snap to Sell

Photo-to-listing app. A user signs in (Supabase email link), takes one photo of a product, and gets a title,
description and price. Optional professional background removal via Photoroom.

## Stack
Next.js 14 (App Router, TypeScript), Supabase (auth + Postgres), Anthropic API, Photoroom API, Stripe (subscriptions + credit packs). Deploy on Vercel.

## Structure
- app/page.tsx: UI (login, upload, results, photo compositing in the browser)
- app/api/scan/route.ts: checks login, takes 1 credit, calls listing + photo, refunds on failure
- lib/listing.ts: Anthropic call (cheap model + limited web search), lib/photo.ts: Photoroom cutout
- supabase/schema.sql: profiles table (credits), credit functions, RLS
- supabase/002_billing.sql: plan columns, stripe_events (idempotency), grant_credits
- lib/plans.ts: plans/prices/credits (source of truth), lib/stripe.ts: Stripe client + helpers (server only)
- app/api/checkout, app/api/portal: Stripe Checkout / Billing Portal sessions
- app/api/stripe/webhook/route.ts: the only place credits are added after payment
- scripts/stripe-setup.mts: creates Stripe products/prices/portal from lib/plans.ts (`node --env-file=.env scripts/stripe-setup.mts`)

## Rules
- API keys and the Supabase service role key stay server-side. Never put them in client code.
- Credits are only changed by the server via consume_credit / refund_credit / grant_credits (webhook, once per Stripe event).
- To change prices, edit lib/plans.ts and re-run the setup script (it moves the lookup key to a new price).
- Keep cost per scan low. Check the `usage` log line for tokens and searches.

## Next steps
1. Saved listing history (new table, RLS per user)
2. Multi-photo scans, barcode scan
3. Rate limiting, error monitoring (Sentry), tests
