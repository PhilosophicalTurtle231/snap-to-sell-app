import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { admin } from "@/lib/supabaseAdmin";
import { PLANS, planByLookupKey, type PlanKey } from "@/lib/plans";
import { stripe } from "@/lib/stripe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Stripe calls this after payments. Credits are only ever added here, once per event.
export async function POST(req: Request) {
  const body = await req.text();
  if (!process.env.STRIPE_WEBHOOK_SECRET) {
    console.error("STRIPE_WEBHOOK_SECRET is not set: payments cannot be credited. See .env.example.");
    return NextResponse.json({ error: "Webhook not configured" }, { status: 500 }); // 500 so Stripe retries later
  }
  let event: Stripe.Event;
  try {
    event = stripe().webhooks.constructEvent(body, req.headers.get("stripe-signature") ?? "", process.env.STRIPE_WEBHOOK_SECRET ?? "");
  } catch (e) {
    console.error("webhook signature check failed:", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Bad signature" }, { status: 400 });
  }

  try {
    switch (event.type) {
      // One-time credit pack. Async methods (e.g. bank transfer) arrive later as async_payment_succeeded.
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded": {
        const s = event.data.object;
        if (s.mode !== "payment" || s.payment_status !== "paid") break;
        const plan = PLANS[s.metadata?.plan as PlanKey];
        const uid = s.metadata?.uid;
        if (!plan || !uid) throw new Error("checkout session missing plan/uid metadata: " + s.id);
        await grant(uid, plan.credits, event);
        break;
      }

      // Subscription paid: first month and every renewal. Mid-cycle upgrades get credits from the next renewal.
      case "invoice.paid": {
        const inv = event.data.object;
        if (inv.billing_reason !== "subscription_create" && inv.billing_reason !== "subscription_cycle") break;
        const ref = inv.parent?.subscription_details?.subscription;
        if (!ref) break;
        const sub = typeof ref === "string" ? await stripe().subscriptions.retrieve(ref) : ref;
        const { uid, plan } = await sync(sub);
        if (!plan) throw new Error("subscription has unknown price: " + sub.id);
        await grant(uid, PLANS[plan].credits, event);
        break;
      }

      case "customer.subscription.created":
      case "customer.subscription.updated":
      case "customer.subscription.deleted":
        // Re-read so a late or retried event can't overwrite newer state.
        await sync(await stripe().subscriptions.retrieve(event.data.object.id));
        break;
    }
  } catch (e) {
    console.error(`webhook ${event.type} ${event.id} failed:`, e);
    return NextResponse.json({ error: "Handler failed" }, { status: 500 }); // Stripe retries
  }
  return NextResponse.json({ received: true });
}

async function grant(uid: string, amount: number, event: Stripe.Event) {
  const { data, error } = await admin().rpc("grant_credits", { uid, amount, event_id: event.id, event_type: event.type });
  if (error) throw new Error("grant_credits: " + error.message);
  console.log(data === null ? `event ${event.id} already processed` : `granted ${amount} credits to ${uid}, balance ${data}`);
}

// Copies subscription state onto the user's profile.
async function sync(sub: Stripe.Subscription): Promise<{ uid: string; plan: PlanKey | null }> {
  const customer = typeof sub.customer === "string" ? sub.customer : sub.customer.id;
  let uid = sub.metadata?.uid;
  if (!uid) {
    const { data } = await admin().from("profiles").select("id").eq("stripe_customer_id", customer).single();
    uid = data?.id;
  }
  if (!uid) throw new Error("no user for customer " + customer);

  const item = sub.items.data[0];
  const plan = planByLookupKey(item?.price.lookup_key) ?? ((sub.metadata?.plan as PlanKey) || null);
  const live = ["active", "trialing", "past_due"].includes(sub.status);
  const { error } = await admin()
    .from("profiles")
    .update({
      plan: live && plan ? plan : "free",
      plan_status: sub.status,
      plan_renews_at: live && item ? new Date(item.current_period_end * 1000).toISOString() : null,
      stripe_customer_id: customer,
    })
    .eq("id", uid);
  if (error) throw new Error("profile update: " + error.message);
  return { uid, plan };
}
