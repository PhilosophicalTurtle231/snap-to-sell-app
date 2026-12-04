# Snap to Sell

Photo-to-listing app. A user signs in (Supabase email link), takes one photo of a product, and gets a title,
description and price. Optional professional background removal via Photoroom.

## Stack
Next.js 14 (App Router, TypeScript), Supabase (auth + Postgres), Anthropic API, Photoroom API. Deploy on Vercel.

## Structure
- app/page.tsx: UI (login, upload, results, photo compositing in the browser)
- app/api/scan/route.ts: checks login, takes 1 credit, calls listing + photo, refunds on failure
- lib/listing.ts: Anthropic call (cheap model + limited web search), lib/photo.ts: Photoroom cutout
- supabase/schema.sql: profiles table (credits), credit functions, RLS

## Rules
- API keys and the Supabase service role key stay server-side. Never put them in client code.
- Credits are only changed by the server via consume_credit / refund_credit.
- Keep cost per scan low. Check the `usage` log line for tokens and searches.

## Next steps
1. Stripe subscriptions / credit packs and a webhook that adds credits
2. Saved listing history (new table, RLS per user)
3. Multi-photo scans, barcode scan
4. Rate limiting, error monitoring (Sentry), tests
