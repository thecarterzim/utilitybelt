import { copyRemoteRecipeImage, storeRecipeImage } from "@/lib/server/recipe-images";

// Makes a photo for a recipe that has none to borrow (one described in a few
// words) through Vercel AI Gateway's OpenAI-compatible image endpoint, then
// saves it to the recipe-images bucket like any other recipe photo.
//
// Needs AI_GATEWAY_API_KEY (Vercel project env + .env.local). The model is an
// image model ID from https://ai-gateway.vercel.sh/v1/models, overridable with
// AI_GATEWAY_IMAGE_MODEL.

const GATEWAY_URL = "https://ai-gateway.vercel.sh/v1/images/generations";
const DEFAULT_MODEL = "bfl/flux-3-image";

export type PhotoResult = { url: string } | { error: string };

export function recipePhotoPrompt(name: string, ingredients: string[]): string {
  const shown = ingredients.slice(0, 8).join(", ");
  return (
    `Appetizing overhead food photograph of a home-cooked dish: ${name}. ` +
    (shown ? `It visibly contains ${shown}. ` : "") +
    "Served simply on a plate or sheet pan on a light kitchen counter, soft natural daylight, " +
    "realistic, true-to-life portion, no people, no hands, no text or labels."
  );
}

export async function generateRecipePhoto(prompt: string): Promise<PhotoResult> {
  const key = process.env.AI_GATEWAY_API_KEY;
  if (!key) return { error: "Photo skipped: AI_GATEWAY_API_KEY isn't set up yet." };

  try {
    const res = await fetch(GATEWAY_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: process.env.AI_GATEWAY_IMAGE_MODEL || DEFAULT_MODEL,
        prompt,
        n: 1,
        size: "1024x1024",
      }),
      signal: AbortSignal.timeout(90_000),
    });
    if (!res.ok) {
      const detail = (await res.text()).slice(0, 200);
      return { error: `Photo skipped: the image service returned ${res.status}${detail ? ` (${detail})` : ""}.` };
    }
    const json = (await res.json()) as { data?: { b64_json?: string; url?: string }[] };
    const image = json.data?.[0];
    if (image?.b64_json) {
      const bytes = Buffer.from(image.b64_json, "base64");
      // PNG starts with 0x89 'P'; anything else here is JPEG in practice.
      const type = bytes[0] === 0x89 && bytes[1] === 0x50 ? "image/png" : "image/jpeg";
      return { url: await storeRecipeImage(bytes, type) };
    }
    if (image?.url) {
      const url = await copyRemoteRecipeImage(image.url);
      return url ? { url } : { error: "Photo skipped: couldn't download the generated image." };
    }
    return { error: "Photo skipped: the image service returned no image." };
  } catch (err) {
    return { error: `Photo skipped: ${err instanceof Error ? err.message : "the image service didn't respond"}.` };
  }
}
