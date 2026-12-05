// One-time Stripe setup: creates products, prices and the customer billing portal from lib/plans.ts.
// Safe to run again (skips what exists). Run separately for test and live keys:
//   node --env-file=.env scripts/stripe-setup.mts
import Stripe from "stripe";
import { PLANS, type PlanKey } from "../lib/plans.ts";

const key = process.env.STRIPE_SECRET_KEY;
if (!key) throw new Error("Set STRIPE_SECRET_KEY in .env first");
const stripe = new Stripe(key);
console.log(key.startsWith("sk_live") ? "LIVE mode" : "Test mode");

const subPrices: { product: string; prices: string[] }[] = [];

for (const k of Object.keys(PLANS) as PlanKey[]) {
  const p = PLANS[k];
  const existing = (await stripe.prices.list({ lookup_keys: [p.lookupKey], expand: ["data.product"] })).data[0];
  let price = existing;
  if (existing && (existing.unit_amount !== p.amount || existing.currency !== p.currency)) {
    // Amount changed in plans.ts: new price takes over the lookup key, existing subscribers keep the old one.
    console.log(`~ ${p.name}: price changed, creating new price`);
    price = await stripe.prices.create({
      product: typeof existing.product === "string" ? existing.product : existing.product.id,
      unit_amount: p.amount, currency: p.currency, lookup_key: p.lookupKey, transfer_lookup_key: true,
      ...(p.mode === "subscription" ? { recurring: { interval: "month" as const } } : {}),
    });
  } else if (!existing) {
    price = await stripe.prices.create({
      unit_amount: p.amount, currency: p.currency, lookup_key: p.lookupKey,
      product_data: { name: `Snap to Sell ${p.name}`, metadata: { plan: k } },
      ...(p.mode === "subscription" ? { recurring: { interval: "month" as const } } : {}),
    });
    console.log(`+ ${p.name}: created ${price.id}`);
  } else console.log(`= ${p.name}: ${price!.id}`);

  if (p.mode === "subscription") {
    const product = typeof price!.product === "string" ? price!.product : price!.product.id;
    subPrices.push({ product, prices: [price!.id] });
  }
}

const portals = await stripe.billingPortal.configurations.list({ is_default: true, limit: 1 });
if (portals.data.length) console.log("= Billing portal already configured");
else {
  await stripe.billingPortal.configurations.create({
    business_profile: { headline: "Snap to Sell: manage your plan" },
    features: {
      invoice_history: { enabled: true },
      payment_method_update: { enabled: true },
      customer_update: { enabled: true, allowed_updates: ["email", "address", "tax_id"] },
      subscription_cancel: { enabled: true, mode: "at_period_end" },
      subscription_update: {
        enabled: true,
        default_allowed_updates: ["price"],
        proration_behavior: "create_prorations",
        products: subPrices,
      },
    },
  });
  console.log("+ Billing portal configured");
}
console.log("Done.");
