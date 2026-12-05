// Single source of truth for plans. Safe to import in the browser (no secrets).
// Prices live in Stripe; scripts/stripe-setup.ts creates them from this list using the lookup keys.

export type PlanKey = "starter" | "pro" | "pack";

export type Plan = {
  name: string;
  mode: "subscription" | "payment";
  credits: number; // per month for subscriptions, once for packs
  amount: number; // in cents
  currency: "eur";
  lookupKey: string;
  blurb: string;
  features: string[];
};

export const FREE_CREDITS = 3;

export const PLANS: Record<PlanKey, Plan> = {
  starter: {
    name: "Starter",
    mode: "subscription",
    credits: 60,
    amount: 900,
    currency: "eur",
    lookupKey: "snap_starter_monthly",
    blurb: "For casual sellers clearing out a few things.",
    features: ["60 scans every month", "Unused scans roll over", "Studio background removal", "Cancel anytime"],
  },
  pro: {
    name: "Pro",
    mode: "subscription",
    credits: 200,
    amount: 2400,
    currency: "eur",
    lookupKey: "snap_pro_monthly",
    blurb: "For resellers listing every day.",
    features: ["200 scans every month", "Unused scans roll over", "Studio background removal", "Best price per scan"],
  },
  pack: {
    name: "Credit pack",
    mode: "payment",
    credits: 20,
    amount: 500,
    currency: "eur",
    lookupKey: "snap_pack_20",
    blurb: "No subscription. Top up when you need it.",
    features: ["20 scans, one-time", "Never expire", "Studio background removal"],
  },
};

export const planByLookupKey = (k: string | null | undefined) =>
  (Object.keys(PLANS) as PlanKey[]).find((p) => PLANS[p].lookupKey === k) ?? null;

export const money = (cents: number) => "€" + (cents % 100 ? (cents / 100).toFixed(2) : cents / 100);
