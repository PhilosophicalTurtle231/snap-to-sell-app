"use client";
import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabaseBrowser";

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

  useEffect(() => {
    if (!session) { setCredits(null); return; }
    supabase.from("profiles").select("credits").single().then(({ data }) => setCredits(data?.credits ?? null));
  }, [session]);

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
    <main>
      <h1>📸 Snap to Sell</h1>
      <p className="sub">One photo in. Title, description and a price out.</p>

      {!session ? (
        <div className="card">
          <span className="label" style={{ marginTop: 0 }}>Sign in with email</span>
          <input type="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
          <div className="row"><button className="btn" disabled={!email || sent} onClick={login}>{sent ? "Check your email for the link" : "Send me a login link"}</button></div>
          {err && <p className="err">{err}</p>}
        </div>
      ) : (
        <>
          <p className="note">{session.user.email} · {credits ?? "…"} scans left · <a href="#" onClick={(e) => { e.preventDefault(); supabase.auth.signOut(); }}>sign out</a></p>
          <label className="drop">
            {preview ? <img src={preview} alt="Your product" /> : <><span style={{ fontSize: 44 }}>📷</span><strong>Take or choose a photo</strong></>}
            <input type="file" accept="image/*" capture="environment" hidden onChange={(e) => pick(e.target.files?.[0])} />
          </label>
          <div className="row">
            <span>Currency</span>
            <select value={cur} onChange={(e) => setCur(e.target.value)}><option>RON</option><option>EUR</option><option>USD</option><option>GBP</option></select>
            <label className="note"><input type="checkbox" checked={pro} onChange={(e) => setPro(e.target.checked)} /> Remove background (pro)</label>
          </div>
          <div className="row"><button className="btn" disabled={!blob || busy} onClick={scan}>{busy ? "Working…" : "Create my listing"}</button></div>
          {err && <p className="err">{err}</p>}
        </>
      )}

      {listing && (
        <>
          <div className="card">
            <span className="label" style={{ marginTop: 0 }}>Product photo</span>
            <img className="result" src={photo || preview} alt="Product" />
            {photoNote && <p className="note">{photoNote}</p>}
            <div className="row"><a className="btn ghost" style={{ textAlign: "center", textDecoration: "none" }} href={photo || preview} download="product.jpg">Download photo</a></div>
          </div>
          <div className="card">
            <span className="label" style={{ marginTop: 0 }}>Title</span>
            <input type="text" defaultValue={listing.title} key={listing.title} />
            <span className="label">Description</span>
            <textarea defaultValue={listing.description} key={listing.description} />
            <div className="row">
              <button className="btn ghost" onClick={() => copy(listing.title)}>Copy title</button>
              <button className="btn ghost" onClick={() => copy(listing.description)}>Copy description</button>
            </div>
          </div>
          <div className="card">
            <span className="label" style={{ marginTop: 0 }}>Suggested price ({listing.confidence} confidence)</span>
            <div className="price">{Math.round(listing.price)} {cur}</div>
            <p className="note">range {Math.round(listing.price_low)}–{Math.round(listing.price_high)} {cur}</p>
            <ul className="comps">{listing.comps?.map((c, i) => <li key={i}><span>{c.platform}</span><span className="note">{c.range} {cur}</span></li>)}</ul>
            <p className="note">{listing.notes} Prices come from web research and can be off. Check a sold listing or two before posting.</p>
          </div>
        </>
      )}
    </main>
  );
}
