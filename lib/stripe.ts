// Server only. Never import from client components.
import Stripe from "stripe";
import { admin } from "@/lib/supabaseAdmin";

let client: Stripe | null = null;
export function stripe(): Stripe {
  if (!client) {
    const key = process.env.STRIPE_SECRET_KEY;
    if (!key) throw new Error("Payments are not configured (STRIPE_SECRET_KEY missing)");
    client = new Stripe(key);
  }
  return client;
}

// Lookup key -> price id, cached per server instance.
const prices = new Map<string, string>();
export async function priceId(lookupKey: string): Promise<string> {
  const hit = prices.get(lookupKey);
  if (hit) return hit;
  const { data } = await stripe().prices.list({ lookup_keys: [lookupKey], active: true, limit: 1 });
  if (!data[0]) throw new Error(`Stripe price "${lookupKey}" not found. Run: node scripts/stripe-setup.mts`);
  prices.set(lookupKey, data[0].id);
  return data[0].id;
}

// Returns the user's Stripe customer id, creating the customer on first purchase.
export async function customerFor(user: { id: string; email?: string }): Promise<string> {
  const { data } = await admin().from("profiles").select("stripe_customer_id").eq("id", user.id).single();
  if (data?.stripe_customer_id) return data.stripe_customer_id;
  const c = await stripe().customers.create(
    { email: user.email, metadata: { uid: user.id } },
    { idempotencyKey: "customer-" + user.id },
  );
  const { error } = await admin().from("profiles").update({ stripe_customer_id: c.id }).eq("id", user.id);
  if (error) throw new Error("Could not save customer: " + error.message);
  return c.id;
}

export function siteUrl(req: Request) {
  return process.env.SITE_URL || new URL(req.url).origin;
}
