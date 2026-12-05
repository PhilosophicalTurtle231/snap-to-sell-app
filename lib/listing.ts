const MODEL = process.env.MODEL || "claude-haiku-5-5";
const SEARCH_USES = Number(process.env.SEARCH_USES) || 2;
const SEARCH = process.env.WEB_SEARCH !== "off";

function prompt(currency: string, condition: string) {
  return `You are an expert reseller helping a seller list ONE item from the attached photo.
1. Identify the product as specifically as possible (brand, model, color, size, material if visible).
${SEARCH ? "2. Use web search to find what this exact or very similar item currently sells for on eBay (sold listings if possible), Vinted, OLX, Facebook Marketplace, Amazon and similar. Base the price on what you find." : "2. Estimate pricing from your knowledge of typical prices on eBay, Vinted, OLX, Facebook Marketplace and Amazon."}
3. Write a marketplace listing.
Seller currency: ${currency}. ${condition ? "Seller says condition is: " + condition + "." : "Judge the condition from the photo."}
Rules: never invent specs you cannot see; if unsure, say so in "notes" and lower "confidence". Description: 90-150 words, honest, scannable, ends with a short condition line. Convert prices to ${currency}.
Write valid JSON: escape any double quotes inside strings and never put line breaks inside a string value. Your FINAL message must be ONLY this JSON, no markdown:
{"product":"","category":"","condition":"","title":"max 80 chars, keyword-rich","description":"","price":0,"price_low":0,"price_high":0,"comps":[{"platform":"","range":"e.g. 40-60"}],"confidence":"high|medium|low","notes":"short pricing caveat"}`;
}

type Block = { type: string; text?: string };

async function callClaude(body: Record<string, unknown>) {
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": process.env.ANTHROPIC_API_KEY!,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data?.error?.message || "Anthropic API error " + r.status);
  return data;
}

// With web search the real answer comes after the last search block; earlier text is just narration.
function extractText(content: Block[]): string {
  let start = 0;
  content.forEach((b, i) => { if (b.type === "web_search_tool_result" || b.type === "server_tool_use") start = i + 1; });
  const tail = content.slice(start).filter((b) => b.type === "text").map((b) => b.text).join("");
  return tail || content.filter((b) => b.type === "text").map((b) => b.text).join("");
}

function tryParse(text: string) {
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  if (a < 0 || b < a) return null;
  try { return JSON.parse(text.slice(a, b + 1)); } catch { return null; }
}

export async function makeListing(image: string, currency: string, condition: string) {
  const body: Record<string, unknown> = {
    model: MODEL,
    max_tokens: 2000,
    messages: [
      {
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: "image/jpeg", data: image } },
          { type: "text", text: prompt(currency, condition) },
        ],
      },
    ],
  };
  if (SEARCH) body.tools = [{ type: "web_search_20250305", name: "web_search", max_uses: SEARCH_USES }];

  const data = await callClaude(body);
  // Real cost per scan: multiply by your model prices in the Anthropic console
  console.log("usage", JSON.stringify({ model: MODEL, in: data.usage?.input_tokens, out: data.usage?.output_tokens, searches: data.usage?.server_tool_use?.web_search_requests }));

  const text = extractText(data.content);
  let out = tryParse(text);
  if (!out) { // the model sometimes breaks the JSON (stray quote, missing comma): one cheap repair pass
    console.warn("Answer was not valid JSON, asking for a repair. Raw answer:", text.slice(0, 1500));
    const fixed = await callClaude({
      model: MODEL,
      max_tokens: 1500,
      messages: [{ role: "user", content: "The text below should be ONE valid JSON object but has syntax errors (unescaped quotes, missing commas, stray text). Return ONLY the corrected valid JSON, keeping all the content.\n\n" + text }],
    });
    out = tryParse(extractText(fixed.content));
  }
  if (!out) throw new Error("Could not read the AI answer. Please try again.");
  return out;
}
