# Snap to Sell (Next.js prototype)

## Setup
1. **Supabase**: create a free project at supabase.com. SQL Editor > paste `supabase/schema.sql` > Run.
   Authentication > URL Configuration: set Site URL to `http://localhost:3000` (add your Vercel URL later).
2. Copy `.env.example` to `.env.local` and fill in the Supabase URL and keys (Project Settings > API),
   your `ANTHROPIC_API_KEY`, and optionally `PHOTOROOM_API_KEY`.
3. Install Node 18+, then in this folder run:
   `npm install` then `npm run dev` and open http://localhost:3000
4. Sign in with your email, click the link, and scan a product. New users get 3 free scans.

## Deploy
Push to GitHub, import the repo in vercel.com, add the same environment variables, deploy.
Add the Vercel URL to Supabase Auth > URL Configuration.

## Notes
- This was written without being run. If `npm run dev` shows an error, paste it to Claude Code and ask it to fix it.
- Each scan costs real money (AI + optional Photoroom). Watch the `usage` lines in the terminal.
