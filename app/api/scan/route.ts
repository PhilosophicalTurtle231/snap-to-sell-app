import { NextResponse } from "next/server";
import { admin, userFromRequest } from "@/lib/supabaseAdmin";
import { makeListing } from "@/lib/listing";
import { cutout } from "@/lib/photo";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: Request) {
  const user = await userFromRequest(req);
  if (!user) return NextResponse.json({ error: "Please sign in" }, { status: 401 });

  const { image, currency = "EUR", condition = "", pro = false } = await req.json();
  if (!image || typeof image !== "string" || image.length > 6_000_000)
    return NextResponse.json({ error: "Missing or too large image" }, { status: 400 });
  const cur = String(currency).replace(/[^A-Za-z]/g, "").slice(0, 5) || "EUR";
  const cond = String(condition).replace(/[^\w –-]/g, "").slice(0, 40);

  // One credit per scan, taken before any paid call
  const { data: left, error } = await admin().rpc("consume_credit", { uid: user.id });
  if (error) {
    console.error("consume_credit failed:", error);
    return NextResponse.json({ error: "Could not check credits" }, { status: 500 });
  }
  if (left === null) return NextResponse.json({ error: "No credits left" }, { status: 402 });

  try {
    const [listing, cut] = await Promise.all([
      makeListing(image, cur, cond),
      pro ? cutout(image).catch(() => null) : Promise.resolve(null),
    ]);
    return NextResponse.json({ listing, cutout: cut, credits: left });
  } catch (e) {
    await admin().rpc("refund_credit", { uid: user.id }); // failed scans are free
    console.error(e);
    return NextResponse.json({ error: e instanceof Error ? e.message : "Server error" }, { status: 500 });
  }
}
