// Snap to Sell – zero-dependency Node 18+ server.
// Keeps your Anthropic API key on the server and exposes POST /api/listing.
const http = require("http");
const fs = require("fs");
const path = require("path");

// Minimal .env loader
try {
  fs.readFileSync(path.join(__dirname, ".env"), "utf8").split("\n").forEach(l => {
    const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  });
} catch (_) {}

const KEY = process.env.ANTHROPIC_API_KEY;
const PORT = process.env.PORT || 3000;
const MODEL = process.env.MODEL || "claude-haiku-5-5"; // cheap + fast; try claude-sonnet-5-5 if accuracy is not good enough
const SEARCH_USES = Number(process.env.SEARCH_USES) || 2; // web searches per scan (main cost driver)
const SEARCH = process.env.WEB_SEARCH !== "off"; // live price research
const MAX_BODY = 8 * 1024 * 1024;
if (!KEY) { console.error("Missing ANTHROPIC_API_KEY (see .env.example)"); process.exit(1); }

// Tiny per-IP rate limit: 10 requests / minute
const hits = new Map();
function limited(ip) {
  const now = Date.now(), arr = (hits.get(ip) || []).filter(t => now - t < 60000);
  arr.push(now); hits.set(ip, arr);
  return arr.length > 10;
}

function buildPrompt(currency, condition) {
  return `You are an expert reseller helping a seller list ONE item from the attached photo.
1. Identify the product as specifically as possible (brand, model, color, size, material if visible).
${SEARCH ? "2. Use web search to find what this exact or very similar item currently sells for on eBay (sold listings if possible), Vinted, OLX, Facebook Marketplace, Amazon and similar. Base the price on what you actually find." : "2. Estimate pricing from your knowledge of typical sold/asking prices on eBay, Vinted, OLX, Facebook Marketplace and Amazon."}
3. Write a marketplace listing.
Seller currency: ${currency}. ${condition ? "Seller says condition is: " + condition + "." : "Judge the condition from the photo."}
Rules: never invent specs you cannot see; if unsure, say so in "notes" and lower "confidence". Description: 90-150 words, honest, scannable, ends with a short condition line. Convert prices to ${currency}.
Your FINAL message must be ONLY this JSON, no markdown:
{"product":"","category":"","condition":"","title":"max 80 chars, keyword-rich","description":"","price":number,"price_low":number,"price_high":number,"comps":[{"platform":"","range":"e.g. 40-60"}],"confidence":"high|medium|low","notes":"short pricing caveat"}`;
}

async function makeListing({ image, currency, condition }) {
  const body = {
    model: MODEL,
    max_tokens: 2000,
    messages: [{
      role: "user",
      content: [
        { type: "image", source: { type: "base64", media_type: "image/jpeg", data: image } },
        { type: "text", text: buildPrompt(currency, condition) }
      ]
    }]
  };
  if (SEARCH) body.tools = [{ type: "web_search_20250305", name: "web_search", max_uses: SEARCH_USES }];

  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  const data = await r.json();
  if (!r.ok) throw new Error((data.error && data.error.message) || "Anthropic API error " + r.status);
  // Real cost per scan: multiply these numbers by your model prices in the Anthropic console
  if (data.usage) console.log("usage", JSON.stringify({ model: MODEL, in: data.usage.input_tokens, out: data.usage.output_tokens, searches: data.usage.server_tool_use && data.usage.server_tool_use.web_search_requests }));

  const text = data.content.filter(b => b.type === "text").map(b => b.text).join("\n");
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  if (a < 0 || b < 0) throw new Error("Model did not return JSON");
  return JSON.parse(text.slice(a, b + 1));
}

function send(res, code, obj, type = "application/json") {
  res.writeHead(code, { "content-type": type });
  res.end(type === "application/json" ? JSON.stringify(obj) : obj);
}

http.createServer((req, res) => {
  if (req.method === "GET" && (req.url === "/" || req.url === "/index.html")) {
    return send(res, 200, fs.readFileSync(path.join(__dirname, "public", "index.html")), "text/html; charset=utf-8");
  }
  if (req.method === "POST" && req.url === "/api/listing") {
    if (limited(req.socket.remoteAddress)) return send(res, 429, { error: "Too many requests. Wait a minute." });
    let size = 0; const chunks = [];
    req.on("data", c => { size += c.length; if (size > MAX_BODY) { req.destroy(); } else chunks.push(c); });
    req.on("end", async () => {
      try {
        const { image, currency = "EUR", condition = "" } = JSON.parse(Buffer.concat(chunks).toString());
        if (!image) return send(res, 400, { error: "No image" });
        const cur = String(currency).slice(0, 5).replace(/[^A-Za-z]/g, "") || "EUR";
        const cond = String(condition).slice(0, 40).replace(/[^\w –-]/g, "");
        send(res, 200, await makeListing({ image, currency: cur, condition: cond }));
      } catch (e) {
        console.error(e);
        send(res, 500, { error: e.message || "Server error" });
      }
    });
    return;
  }
  send(res, 404, { error: "Not found" });
}).listen(PORT, () => console.log("Snap to Sell running at http://localhost:" + PORT));
