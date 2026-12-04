// Professional cutout via Photoroom Remove Background API (Basic plan). Returns PNG base64 or null.
export async function cutout(image: string): Promise<string | null> {
  const key = process.env.PHOTOROOM_API_KEY;
  if (!key) return null;
  const form = new FormData();
  form.append("image_file", new Blob([new Uint8Array(Buffer.from(image, "base64"))], { type: "image/jpeg" }), "photo.jpg");
  form.append("format", "png");
  const r = await fetch("https://sdk.photoroom.com/v1/segment", { method: "POST", headers: { "x-api-key": key }, body: form });
  if (!r.ok) {
    console.error("Photoroom error", r.status, (await r.text()).slice(0, 200));
    return null;
  }
  return Buffer.from(await r.arrayBuffer()).toString("base64");
}
