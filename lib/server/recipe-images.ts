import { createAdminClient } from "@/lib/supabase/server";

// Recipe photos live in a public Supabase Storage bucket, so a photo copied
// from a source page keeps working after the original moves or expires
// (TikTok cover URLs expire within days). recipes.image_url holds the public
// URL. Server-only: this uses the service role key.

export const RECIPE_IMAGE_BUCKET = "recipe-images";

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const EXT_BY_TYPE: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
};

const BROWSER_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15";

let bucketReady = false;

async function ensureBucket() {
  if (bucketReady) return;
  const supabase = createAdminClient();
  const { data } = await supabase.storage.getBucket(RECIPE_IMAGE_BUCKET);
  if (!data) {
    const { error } = await supabase.storage.createBucket(RECIPE_IMAGE_BUCKET, { public: true });
    if (error && !/already exists/i.test(error.message)) throw new Error(error.message);
  }
  bucketReady = true;
}

export function isStoredRecipeImage(url: string | null | undefined): boolean {
  return !!url && url.includes(`/storage/v1/object/public/${RECIPE_IMAGE_BUCKET}/`);
}

// Saves image bytes under a fresh random name and returns the public URL.
export async function storeRecipeImage(bytes: ArrayBuffer | Uint8Array, contentType: string): Promise<string> {
  const ext = EXT_BY_TYPE[contentType];
  if (!ext) throw new Error("That file isn't a supported image type.");
  if (bytes.byteLength > MAX_IMAGE_BYTES) throw new Error("That image is too large.");
  await ensureBucket();
  const supabase = createAdminClient();
  const path = `${crypto.randomUUID()}.${ext}`;
  const { error } = await supabase.storage
    .from(RECIPE_IMAGE_BUCKET)
    .upload(path, bytes, { contentType, cacheControl: "31536000", upsert: false });
  if (error) throw new Error(error.message);
  return supabase.storage.from(RECIPE_IMAGE_BUCKET).getPublicUrl(path).data.publicUrl;
}

// Copies a remote image (a source page's og:image) into our bucket. Returns
// null rather than throwing: a missing photo should never block saving the
// recipe itself.
export async function copyRemoteRecipeImage(url: string): Promise<string | null> {
  if (!/^https?:\/\//i.test(url)) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": BROWSER_UA, Accept: "image/avif,image/webp,image/*,*/*;q=0.8" },
      redirect: "follow",
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const contentType = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    if (!EXT_BY_TYPE[contentType]) return null;
    const bytes = await res.arrayBuffer();
    return await storeRecipeImage(bytes, contentType);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
