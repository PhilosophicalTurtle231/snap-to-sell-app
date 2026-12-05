import { NextResponse } from "next/server";
import { admin, userFromRequest } from "@/lib/supabaseAdmin";
import { siteUrl, stripe } from "@/lib/stripe";

export const runtime = "nodejs";

// Stripe-hosted page where users update their card, switch plan, see invoices or cancel.
export async function POST(req: Request) {
  const user = await userFromRequest(req);
  if (!user) return NextResponse.json({ error: "Please sign in" }, { status: 401 });

  const { data } = await admin().from("profiles").select("stripe_customer_id").eq("id", user.id).single();
  if (!data?.stripe_customer_id) return NextResponse.json({ error: "No billing account yet" }, { status: 400 });

  try {
    const s = await stripe().billingPortal.sessions.create({ customer: data.stripe_customer_id, return_url: siteUrl(req) });
    return NextResponse.json({ url: s.url });
  } catch (e) {
    console.error("portal failed:", e);
    return NextResponse.json({ error: e instanceof Error ? e.message : "Could not open billing" }, { status: 500 });
  }
}
