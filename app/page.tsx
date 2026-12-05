"use client";
import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabaseBrowser";
import { FREE_CREDITS, PLANS, money, type PlanKey } from "@/lib/plans";

type Profile = { credits: number; plan: string; plan_status: string | null; plan_renews_at: string | null; stripe_customer_id: string | null };

type Listing = {
  title: string; description: string; category: string; confidence: string; notes: string;
  price: number; price_low: number; price_high: number; comps: { platform: string; range: string }[];
};

function b64(blob: Blob): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(",")[1]);
    r.onerror = rej;
    r.readAsDataURL(blob);
  });
}

async function shrink(file: File): Promise<Blob> {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 1280 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise((res) => c.toBlob((b) => res(b!), "image/jpeg", 0.85));
}

// Puts the cutout on white with gentle lighting and a soft shadow. Returns null if the cutout looks bad.
async function composite(cut: Blob): Promise<Blob | null> {
  const bmp = await createImageBitmap(cut);
  const S = 1200, pad = 0.08;
  const k = Math.min((S * (1 - 2 * pad)) / bmp.width, (S * (1 - 2 * pad)) / bmp.height);
  const w = Math.round(bmp.width * k), h = Math.round(bmp.height * k);
  const p = document.createElement("canvas"); p.width = w; p.height = h;
  const px = p.getContext("2d")!; px.drawImage(bmp, 0, 0, w, h);
  const d = px.getImageData(0, 0, w, h), a = d.data;
  let fg = 0, solid = 0;
  for (let i = 3; i < a.length; i += 4) { if (a[i] > 20) { fg++; if (a[i] > 235) solid++; } }
  const cover = fg / (w * h), mushy = fg ? (fg - solid) / fg : 1;
  if (cover > 0.97 || cover < 0.04 || mushy > 0.12) return null; // product and background too alike
  let sum = 0, n = 0;
  for (let i = 3; i < a.length; i += 4) a[i] = a[i] < 30 ? 0 : a[i] > 225 ? 255 : a[i];
  for (let i = 0; i < a.length; i += 4) if (a[i + 3] > 200) { sum += 0.2126 * a[i] + 0.7152 * a[i + 1] + 0.0722 * a[i + 2]; n++; }
  const gain = Math.max(0.9, Math.min(1.2, 140 / (n ? sum / n : 140)));
  for (let i = 0; i < a.length; i += 4)
    for (let ch = 0; ch < 3; ch++) { const v = (a[i + ch] * gain - 128) * 1.03 + 128; a[i + ch] = v < 0 ? 0 : v > 255 ? 255 : v; }
  px.putImageData(d, 0, 0);
  const c = document.createElement("canvas"); c.width = c.height = S;
  const x = c.getContext("2d")!; x.fillStyle = "#fff"; x.fillRect(0, 0, S, S);
  x.save(); x.shadowColor = "rgba(0,0,0,.22)"; x.shadowBlur = S * 0.025; x.shadowOffsetY = S * 0.012;
  x.drawImage(p, (S - w) / 2, (S - h) / 2); x.restore();
  return new Promise((res) => c.toBlob((b) => res(b), "image/jpeg", 0.92));
}

export default function Home() {
  const [session, setSession] = useState<Session | null>(null);
  const [credits, setCredits] = useState<number | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [paying, setPaying] = useState<string>("");
  const [banner, setBanner] = useState("");
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [preview, setPreview] = useState("");
  const [cur, setCur] = useState("RON");
  const [pro, setPro] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [listing, setListing] = useState<Listing | null>(null);
  const [photo, setPhoto] = useState("");
  const [photoNote, setPhotoNote] = useState("");

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  async function loadProfile() {
    const { data } = await supabase.from("profiles").select("credits, plan, plan_status, plan_renews_at, stripe_customer_id").single();
    setProfile(data); setCredits(data?.credits ?? null);
    return data as Profile | null;
  }

  useEffect(() => {
    if (!session) { setCredits(null); setProfile(null); return; }
    loadProfile();
  }, [session]);

  // Back from Stripe Checkout: the webhook adds credits a moment later, so poll briefly.
  useEffect(() => {
    if (!session) return;
    const q = new URLSearchParams(window.location.search).get("checkout");
    if (!q) return;
    window.history.replaceState(null, "", window.location.pathname);
    if (q === "cancel") { setBanner("Checkout cancelled. You have not been charged."); return; }
    setBanner("Payment complete. Adding your scans…");
    let tries = 0, start: number | null = null;
    const t = setInterval(async () => {
      const p = await loadProfile();
      if (start === null) start = p?.credits ?? 0;
      if (++tries > 15 || (p && (p.credits > start || p.plan !== "free"))) {
        clearInterval(t);
        setBanner(tries > 15 ? "⚠ Payment done, but we haven't received Stripe's confirmation yet. Your scans will appear automatically once it arrives. If they don't within a few minutes, please contact support." : "Thank you! Your credits are ready.");
      }
    }, 2000);
    return () => clearInterval(t);
  }, [session]);

  async function billing(path: "checkout" | "portal", plan?: PlanKey) {
    if (!session) { document.querySelector<HTMLInputElement>("input[type=email]")?.focus(); window.scrollTo({ top: 0, behavior: "smooth" }); return; }
    setPaying(plan || path); setBanner("");
    try {
      const r = await fetch("/api/" + path, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer " + session.access_token },
        body: JSON.stringify({ plan }),
      });
      const j = await r.json();
      if (!r.ok || !j.url) throw new Error(j.error || "Could not open payment page");
      window.location.href = j.url;
    } catch (e) {
      setBanner("⚠ " + (e instanceof Error ? e.message : "Payment error")); setPaying("");
    }
  }

  async function login() {
    setErr("");
    const { error } = await supabase.auth.signInWithOtp({ email, options: { emailRedirectTo: window.location.origin } });
    if (error) setErr(error.message); else setSent(true);
  }

  async function pick(f: File | undefined) {
    if (!f) return;
    const b = await shrink(f);
    setBlob(b); setPreview(URL.createObjectURL(b)); setListing(null); setPhoto(""); setErr("");
  }

  async function scan() {
    if (!blob || !session) return;
    setBusy(true); setErr(""); setPhotoNote("");
    try {
      const r = await fetch("/api/scan", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer " + session.access_token },
        body: JSON.stringify({ image: await b64(blob), currency: cur, pro }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Scan failed");
      setListing(j.listing); setCredits(j.credits);
      let edited: Blob | null = null;
      if (pro && j.cutout) {
        const bin = Uint8Array.from(atob(j.cutout), (c) => c.charCodeAt(0));
        edited = await composite(new Blob([bin], { type: "image/png" }));
        if (!edited) setPhotoNote("Background could not be separated cleanly, so your original photo is shown.");
      } else if (pro) setPhotoNote("Photo service not available, so your original photo is shown.");
      setPhoto(edited ? URL.createObjectURL(edited) : preview);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Something went wrong");
    }
    setBusy(false);
  }

  const copy = (t: string) => navigator.clipboard.writeText(t);

  return (
    <>
      <header className="top">
        <div className="top-in">
          <div className="logo">
            <span className="mark"><svg viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8Z"/><circle cx="7.5" cy="7.5" r="1.5" fill="#fff"/></svg></span>
            Snap to Sell
          </div>
          <div className="spacer" />
          {session && (
            <>
              {profile && profile.plan !== "free" && <span className="pill plan">{PLANS[profile.plan as PlanKey]?.name ?? profile.plan}</span>}
              <a className="pill" href="#pricing"><b>{credits ?? "…"}</b> scans left</a>
              <button className="link" onClick={() => supabase.auth.signOut()}>Sign out</button>
            </>
          )}
        </div>
      </header>

      <section className="hero">
        <div className="hero-in">
          <span className="eyebrow">AI listing assistant</span>
          <h1>One photo. <span>A ready-to-post listing.</span></h1>
          <p className="sub">Get a title, a description and a market-based price in seconds, plus a clean studio-style product photo.</p>
        </div>
      </section>

      <main>
        {banner && <div className={banner.startsWith("⚠") ? "banner bad" : "banner"}><span>{banner}</span><button className="x" aria-label="Close" onClick={() => setBanner("")}>×</button></div>}
        {!session ? (
          <>
            <div className="card">
              <h2>Sign in to get started</h2>
              <p className="hint">We'll email you a secure login link. No password needed. New accounts get 3 free scans.</p>
              <input type="email" placeholder="you@company.com" value={email} onChange={(e) => setEmail(e.target.value)} />
              <div className="row"><button className="btn" disabled={!email || sent} onClick={login}>{sent ? "Check your inbox for the link" : "Send me a login link"}</button></div>
              {sent && <p className="ok">Link sent to {email}. Open it on this device.</p>}
              {err && <p className="err">{err}</p>}
            </div>
            <div className="steps">
              <div className="step"><div className="n">1</div><strong>Snap</strong><span>Take one photo of your item.</span></div>
              <div className="step"><div className="n">2</div><strong>Analyse</strong><span>AI identifies it and checks market prices.</span></div>
              <div className="step"><div className="n">3</div><strong>Sell</strong><span>Copy the listing and post it anywhere.</span></div>
            </div>
          </>
        ) : (
          <div className="card">
            <h2>New listing</h2>
            <p className="hint">Use good light and keep the whole item in frame.</p>
            <label className="drop">
              {preview ? <img src={preview} alt="Your product" /> : (
                <>
                  <span className="ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3Z"/><circle cx="12" cy="13" r="3.5"/></svg></span>
                  <strong>Take or upload a photo</strong>
                  <small>JPG, PNG or HEIC</small>
                </>
              )}
              <input type="file" accept="image/*" capture="environment" hidden onChange={(e) => pick(e.target.files?.[0])} />
            </label>
            <div className="opts">
              <label className="opt">
                <span>Currency<small>Price shown in</small></span>
                <select value={cur} onChange={(e) => setCur(e.target.value)}><option>RON</option><option>EUR</option><option>USD</option><option>GBP</option></select>
              </label>
              <label className="opt">
                <span>Studio background<small>Remove background (pro)</small></span>
                <input className="switch" type="checkbox" checked={pro} onChange={(e) => setPro(e.target.checked)} />
              </label>
            </div>
            <div className="row">
              <button className="btn" disabled={!blob || busy} onClick={scan}>
                {busy ? <><span className="spin" /> Analysing your item…</> : "Create my listing"}
              </button>
            </div>
            {err && <p className="err">{err}{credits === 0 && <> · <a href="#pricing">Get more scans</a></>}</p>}
          </div>
        )}

        {listing && (
          <>
            <div className="grid">
              <div className="card">
                <span className="label">Product photo</span>
                <img className="result" src={photo || preview} alt="Product" />
                {photoNote && <p className="note">{photoNote}</p>}
                <div className="row"><a className="btn ghost" href={photo || preview} download="product.jpg">Download photo</a></div>
              </div>
              <div className="card pricebox">
                <span className="label">Suggested price<span className="badge">{listing.confidence} confidence</span></span>
                <div className="price">{Math.round(listing.price)}<small>{cur}</small></div>
                <p className="range">Range {Math.round(listing.price_low)}–{Math.round(listing.price_high)} {cur}</p>
                <ul className="comps">{listing.comps?.map((c, i) => <li key={i}><span>{c.platform}</span><span>{c.range} {cur}</span></li>)}</ul>
                <p className="note">{listing.notes} Prices come from web research and can be off. Check a sold listing or two before posting.</p>
              </div>
            </div>
            <div className="card">
              <span className="label">Title</span>
              <input type="text" defaultValue={listing.title} key={listing.title} />
              <span className="label">Description</span>
              <textarea defaultValue={listing.description} key={listing.description} />
              <div className="row">
                <button className="btn ghost" onClick={() => copy(listing.title)}>Copy title</button>
                <button className="btn ghost" onClick={() => copy(listing.description)}>Copy description</button>
              </div>
            </div>
          </>
        )}

        <section id="pricing" className="pricing">
          <div className="pricing-head">
            <h2>Simple, transparent pricing</h2>
            <p>Start with {FREE_CREDITS} free scans. One scan = one complete listing. Failed scans are always free.</p>
          </div>
          {profile && profile.plan !== "free" && (
            <div className="current">
              <div>
                <strong>You're on {PLANS[profile.plan as PlanKey]?.name ?? profile.plan}</strong>
                <span>
                  {profile.plan_status === "past_due" ? "Payment failed. Please update your card." :
                    profile.plan_renews_at ? `Renews ${new Date(profile.plan_renews_at).toLocaleDateString()}` : ""}
                </span>
              </div>
              <button className="btn ghost" disabled={!!paying} onClick={() => billing("portal")}>{paying === "portal" ? "Opening…" : "Manage billing"}</button>
            </div>
          )}
          <div className="plans">
            {(Object.keys(PLANS) as PlanKey[]).map((k) => {
              const p = PLANS[k];
              const mine = profile?.plan === k;
              const subLocked = p.mode === "subscription" && !!profile && profile.plan !== "free";
              return (
                <div key={k} className={"plan" + (k === "pro" ? " featured" : "")}>
                  {k === "pro" && <span className="tag">Most popular</span>}
                  <h3>{p.name}</h3>
                  <p className="blurb">{p.blurb}</p>
                  <div className="amount">{money(p.amount)}<span>{p.mode === "subscription" ? "/month" : " one-time"}</span></div>
                  <p className="per">{money(Math.round(p.amount / p.credits))} per scan</p>
                  <ul>{p.features.map((f) => <li key={f}>{f}</li>)}</ul>
                  <button
                    className={"btn" + (k === "pro" ? "" : " ghost")}
                    disabled={!!paying || mine || (subLocked && !mine)}
                    onClick={() => billing("checkout", k)}
                  >
                    {paying === k ? "Opening checkout…" : mine ? "Current plan" : subLocked ? "Switch in Manage billing" : !session ? "Sign in to start" : p.mode === "subscription" ? `Choose ${p.name}` : "Buy credits"}
                  </button>
                </div>
              );
            })}
          </div>
          <p className="fine">Secure payments by Stripe. Cancel anytime and keep your unused scans.</p>
        </section>
      </main>
    </>
  );
}
