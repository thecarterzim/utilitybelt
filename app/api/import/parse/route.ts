import { NextResponse } from "next/server";
import { fetchRecipeSource } from "@/lib/server/fetch-recipe-source";
import { generateRecipePhoto, recipePhotoPrompt } from "@/lib/server/generate-recipe-photo";
import { parseRecipe } from "@/lib/server/parse-recipe";
import type { ParseImage } from "@/lib/server/parse-recipe";
import { createAdminClient } from "@/lib/supabase/server";
import type { LibraryIngredient } from "@/lib/types";

// POST { url?: string, text?: string, images?: [{ mediaType, data }] }
//   or { describe: true, text: string } to have Claude write a recipe from a
//      short description and AI Gateway make its photo
//   or { handwritten: true, text: string, sourceUrl?: string } to tidy up a
//      recipe typed into the app (the link is kept, not fetched)
//   -> { payload: RecipeImportPayload, notes: string, source: {...} }
//   -> { error: string, needsScreenshot?: true }
//
// Unauthenticated, like the rest of the site. A URL is fetched server-side
// first; text and photos go straight to the parser.

export const maxDuration = 120;

const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

async function loadLibrary(): Promise<LibraryIngredient[]> {
  const supabase = createAdminClient();
  const { data, error } = await supabase.from("ingredients").select("*").order("name");
  if (error) throw new Error(error.message);
  return (data || []).map((row) => ({
    id: row.id,
    name: row.name,
    pantryStaple: Boolean(row.pantry_staple),
  }));
}

export async function POST(request: Request) {
  let body: { url?: unknown; text?: unknown; images?: unknown; handwritten?: unknown; describe?: unknown; sourceUrl?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Expected a JSON body." }, { status: 400 });
  }

  const url = typeof body.url === "string" ? body.url.trim() : "";
  const pastedText = typeof body.text === "string" ? body.text.trim() : "";
  const images: ParseImage[] = Array.isArray(body.images)
    ? body.images
        .filter(
          (i): i is ParseImage =>
            !!i && typeof i === "object" && IMAGE_TYPES.has((i as ParseImage).mediaType) && typeof (i as ParseImage).data === "string"
        )
        .slice(0, 6)
    : [];

  if (!url && !pastedText && images.length === 0) {
    return NextResponse.json({ error: "Give me a link, some text, or a photo." }, { status: 400 });
  }

  // Describe-a-recipe: Claude writes the whole recipe from a few words, then
  // AI Gateway makes a photo for it. A failed photo doesn't fail the recipe;
  // the reason goes into the review notes instead.
  if (body.describe === true) {
    if (!pastedText) return NextResponse.json({ error: "Describe the recipe first." }, { status: 400 });
    try {
      const library = await loadLibrary();
      const result = await parseRecipe({ text: pastedText, sourceKind: "described" }, library);
      const ingredientNames = result.payload.recipe.ingredients
        .filter((i) => !i.isSectionHeader)
        .map((i) => i.name);
      const photo = await generateRecipePhoto(recipePhotoPrompt(result.payload.recipe.name, ingredientNames));
      if ("url" in photo) result.payload.recipe.imageUrl = photo.url;
      const notes = "error" in photo ? [result.notes, photo.error].filter(Boolean).join(" ") : result.notes;
      return NextResponse.json({ ...result, notes, source: { kind: "described" } });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Something went wrong.";
      return NextResponse.json({ error: message }, { status: 500 });
    }
  }

  if (body.handwritten === true) {
    const sourceUrl = typeof body.sourceUrl === "string" && /^https?:\/\//i.test(body.sourceUrl.trim()) ? body.sourceUrl.trim() : null;
    try {
      const library = await loadLibrary();
      const result = await parseRecipe({ text: pastedText, sourceUrl, sourceKind: "handwritten" }, library);
      return NextResponse.json({ ...result, source: { kind: "handwritten" } });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Something went wrong.";
      return NextResponse.json({ error: message }, { status: 500 });
    }
  }

  try {
    let text = pastedText;
    let sourceKind: "instagram" | "web" | "text" | "photo" = images.length > 0 && !text ? "photo" : "text";
    let sourceUrl: string | null = null;
    let imageUrl: string | null = null;
    let sourceInfo: Record<string, unknown> = {};

    if (url) {
      let fetched;
      try {
        fetched = await fetchRecipeSource(url);
      } catch (err) {
        // Some sites block non-browser requests outright (403, timeouts).
        // That's a dead end for the link, not for the recipe — offer the
        // screenshot route instead of a bare failure.
        const reason = err instanceof Error ? err.message : "Couldn't fetch that link.";
        return NextResponse.json(
          {
            error: `${reason} Take a screenshot of the recipe (or copy the text) and add it here instead.`,
            needsScreenshot: true,
          },
          { status: 422 }
        );
      }
      sourceUrl = fetched.url;
      imageUrl = fetched.imageUrl ?? null;
      sourceInfo = { kind: fetched.kind, title: fetched.title, chars: fetched.text.length };
      if (fetched.blockedReason && !pastedText && images.length === 0) {
        return NextResponse.json(
          {
            error: `${fetched.blockedReason} Take a screenshot of the recipe (or copy the text) and add it here instead.`,
            needsScreenshot: true,
            source: sourceInfo,
          },
          { status: 422 }
        );
      }
      if (!fetched.blockedReason) {
        text = pastedText ? `${fetched.text}\n\n---\nAdditional pasted text:\n${pastedText}` : fetched.text;
        sourceKind = fetched.kind;
      }
    }

    const library = await loadLibrary();
    const result = await parseRecipe({ text, images, sourceUrl, sourceKind }, library);
    // The page's photo rides along on the payload; it's copied into our own
    // storage when the recipe is saved (importRecipeAction).
    if (imageUrl && result.payload?.recipe) result.payload.recipe.imageUrl = imageUrl;
    return NextResponse.json({ ...result, source: sourceInfo });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Something went wrong.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
