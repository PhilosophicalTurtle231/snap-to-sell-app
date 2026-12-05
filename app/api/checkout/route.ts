import { NextResponse } from "next/server";
import { userFromRequest } from "@/lib/supabaseAdmin";
import { PLANS, type PlanKey } from "@/lib/plans";
import { customerFor, priceId, siteUrl, stripe } from "@/lib/stripe";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const user = await userFromRequest(req);
  if (!user) return NextResponse.json({ error: "Please sign in" }, { status: 401 });

  const { plan } = await req.json().catch(() => ({}));
  const p = PLANS[plan as PlanKey];
  if (!p) return NextResponse.json({ error: "Unknown plan" }, { status: 400 });

  try {
    const customer = await customerFor(user);
    if (p.mode === "subscription") {
      // Ask Stripe, not our DB: the DB is only updated once the webhook arrives.
      const subs = await stripe().subscriptions.list({ customer, status: "all", limit: 10 });
      if (subs.data.some((s) => ["active", "trialing", "past_due", "incomplete"].includes(s.status)))
        return NextResponse.json({ error: "You already have a subscription. Use Manage billing to change it." }, { status: 409 });
    }

    const meta = { uid: user.id, plan: plan as string };
    const base = siteUrl(req);
    const session = await stripe().checkout.sessions.create({
      mode: p.mode,
      customer,
      client_reference_id: user.id,
      line_items: [{ price: await priceId(p.lookupKey), quantity: 1 }],
      metadata: meta,
      ...(p.mode === "subscription" ? { subscription_data: { metadata: meta } } : { payment_intent_data: { metadata: meta } }),
      allow_promotion_codes: true,
      success_url: `${base}/?checkout=success`,
      cancel_url: `${base}/?checkout=cancel`,
    });
    return NextResponse.json({ url: session.url });
  } catch (e) {
    console.error("checkout failed:", e);
    return NextResponse.json({ error: e instanceof Error ? e.message : "Checkout failed" }, { status: 500 });
  }
}
