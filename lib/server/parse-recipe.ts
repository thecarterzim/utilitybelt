// Turns recipe text and/or photos into the app's Import Recipe payload by
// asking Claude to extract it, matching ingredients against the library.

import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { CATEGORIES, SHOPPING_SECTIONS, UNITS } from "@/lib/constants";
import { generateId } from "@/lib/helpers";
import type {
  ImportIngredient,
  LibraryIngredient,
  NewLibraryIngredientInput,
  RecipeImportPayload,
} from "@/lib/types";

const MODEL = "claude-opus-5";

export type ParseImage = {
  mediaType: "image/jpeg" | "image/png" | "image/webp" | "image/gif";
  data: string; // base64, no data: prefix
};

export type ParseInput = {
  text?: string;
  images?: ParseImage[];
  sourceUrl?: string | null;
  sourceKind?: "instagram" | "web" | "text" | "photo" | "handwritten" | "described";
};

export type ParseResult = {
  payload: RecipeImportPayload;
  notes: string;
};

const DraftIngredient = z.object({
  kind: z.enum(["section", "ingredient"]),
  // For a section: the section title. For an ingredient: the cleaned name.
  name: z.string(),
  quantity: z.string(),
  unit: z.enum(UNITS as [string, ...string[]]),
  // The id of the matching library ingredient, or null when it's new.
  libraryId: z.string().nullable(),
  // Only meaningful for new ingredients: whether it's the sort of thing
  // that's always on hand (salt, oil, dried spices).
  pantryStaple: z.boolean(),
  // Only meaningful for new ingredients: where it's found at Trader Joe's,
  // and what one purchase holds (buyLabel "" / buySize 0 when unsure).
  section: z.enum(SHOPPING_SECTIONS as unknown as [string, ...string[]]),
  buyLabel: z.string(),
  buySize: z.number(),
  buySizeUnit: z.enum(UNITS as [string, ...string[]]),
  // Carries a hand-typed recipe's flexible ("swap in what you like")
  // ingredients through a tidy-up. Always "fixed" for anything else.
  flex: z.enum(["fixed", "flexible", "flexible_off"]),
});

const RecipeDraft = z.object({
  name: z.string(),
  category: z.enum(CATEGORIES as [string, ...string[]]),
  servings: z.number().int().min(1),
  ingredients: z.array(DraftIngredient),
  instructions: z.array(z.string()),
  prepSteps: z.array(z.string()),
  notes: z.string(),
});

type RecipeDraftT = z.infer<typeof RecipeDraft>;

function systemPrompt(library: LibraryIngredient[]): string {
  const libraryLines = library
    .map((l) => `${l.id} | ${l.name}${l.pantryStaple ? " | pantry" : ""}`)
    .join("\n");

  return `You convert a recipe (from a website, an Instagram caption, a photo of a recipe, or pasted text) into structured data for a home recipe app. Extract only what the source actually says; never invent ingredients or quantities.

Rules for ingredients:
- One entry per ingredient line, in the source's order. Name in Title Case with purpose context stripped ("Cilantro for garnish" → "Cilantro"), but keep qualifiers that change what you'd buy ("Unsalted Butter", "Coconut Milk (Full-Fat)"). Canned goods carry the size: "Diced Tomatoes (14oz Can)".
- If the source groups ingredients (e.g. "For the sauce"), emit a kind:"section" entry with that title before the group. For a section entry set quantity "", unit "unit", libraryId null, pantryStaple false, flex "fixed".
- quantity is a decimal string ("0.5", not "1/2"). "Juice of 1 lemon" → quantity "1", unit "count", name "Lemon". Unquantified items ("salt to taste") → quantity "1", unit "unit".
- unit must be one of: ${UNITS.join(", ")}. Use "count" for whole items (eggs, lemons, garlic cloves, pitas), "can" for cans, "unit" only when nothing else fits.
- Match each ingredient against the library below. Use a library id only when it is clearly the same thing to buy (case and plural differences are fine; "Olive Oil" matches "olive oil"; "Extra Virgin Olive Oil" does NOT match "Olive Oil"). Otherwise libraryId null.
- pantryStaple is true only for new ingredients that are basics always on hand: salt, pepper, cooking oils, dried spices and herbs, vinegars, baking soda/powder, common condiments. Fresh produce, proteins, dairy and anything perishable are false.
- For new ingredients also set where it's found at Trader Joe's — section, one of: ${SHOPPING_SECTIONS.join(", ")} — and what one purchase holds, in the same kind of unit recipes measure it in: buyLabel is the package word ("can", "box", "bag", "bunch", "head", "tub", "jar", "bottle", "pack", "block", "lb"), buySize how much of buySizeUnit it holds. Examples: Black Beans → "can", 1, "can"; Garlic Cloves → "head", 10, "count"; Broccoli Florets → "bag", 12, "oz"; Plain Greek Yogurt → "tub", 3.5, "cup"; Lemon → "count", 1, "count". If unsure, buyLabel "" and buySize 0. For matched library ingredients and sections use section "Other", buyLabel "", buySize 0, buySizeUnit "count".
- flex is "fixed" unless the line is marked "[flexible]" (→ "flexible") or "[flexible, off by default]" (→ "flexible_off"); only recipes typed into the app carry those markers.

Instructions: one clear step per array entry, in order, in your own words but keeping every temperature, time and quantity exact. If a step belongs to a section, prefix it with the section title in square brackets and upper case, e.g. "[SAUCE] Whisk everything together.".

prepSteps: the steps a helper could do a day or two ahead (marinating, chopping, making a sauce, cooking a grain, roasting a component) as short imperative lines. Empty array if nothing sensibly preps ahead.

servings: an integer; the lower bound of a range; 4 if unstated. category: one of ${CATEGORIES.join(", ")}.

notes: one or two short sentences flagging anything the person should double-check (an illegible quantity, a guessed serving count, an ingredient that might be a duplicate of a library item). Empty string if nothing to flag.

Ingredient library (id | name | pantry):
${libraryLines || "(empty)"}`;
}

function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "ingredient";
}

function draftToPayload(draft: RecipeDraftT, library: LibraryIngredient[], sourceUrl: string | null): RecipeImportPayload {
  const libraryIds = new Set(library.map((l) => l.id));
  const newIngredients = new Map<string, NewLibraryIngredientInput>();
  const ingredients: ImportIngredient[] = [];

  for (const line of draft.ingredients) {
    if (line.kind === "section") {
      ingredients.push({
        id: generateId(),
        name: line.name.trim(),
        quantity: "",
        unit: "g",
        isFlex: false,
        flexDefault: false,
        isSectionHeader: true,
      });
      continue;
    }

    const name = line.name.trim();
    if (!name) continue;
    const matched = line.libraryId && libraryIds.has(line.libraryId) ? line.libraryId : null;
    let newIngredientRef: string | null = null;
    if (!matched) {
      const ref = slugify(name);
      if (!newIngredients.has(ref)) {
        newIngredients.set(ref, {
          ref,
          name,
          pantryStaple: line.pantryStaple,
          section: line.section === "Other" ? null : line.section,
          buyLabel: line.buyLabel.trim() && line.buySize > 0 ? line.buyLabel.trim() : null,
          buySize: line.buyLabel.trim() && line.buySize > 0 ? line.buySize : null,
          buySizeUnit: line.buyLabel.trim() && line.buySize > 0 ? line.buySizeUnit : null,
        });
      }
      newIngredientRef = ref;
    }

    ingredients.push({
      id: generateId(),
      name,
      quantity: line.quantity.trim(),
      unit: line.unit,
      libraryId: matched,
      newIngredientRef,
      isFlex: line.flex !== "fixed",
      flexDefault: line.flex === "flexible",
    });
  }

  return {
    recipe: {
      name: draft.name.trim(),
      category: draft.category,
      servings: draft.servings,
      instructions: draft.instructions.map((s) => s.trim()).filter(Boolean).join("\n"),
      ingredients,
      sourceUrl,
      prepSteps: draft.prepSteps.map((s) => s.trim()).filter(Boolean).join("\n"),
    },
    newIngredients: [...newIngredients.values()],
  };
}

// A recipe typed into the app is already "the source", so the job is polish,
// not extraction. Two deliberate exceptions to "only what the source says":
// ingredients the steps use but the list forgot, and amounts left blank. Both
// have to be called out in notes so the review screen shows them.
const HANDWRITTEN_INTRO = `Here is a recipe someone typed into the app by hand. Tidy it into the same polished format as an imported recipe while keeping it their recipe: the same dish, ingredients and method. Fix capitalization, spelling and wording, make each step one clear instruction, and write prepSteps as you would for any recipe.

Two exceptions to extracting only what's written:
- If a step uses an ingredient that isn't in the list (e.g. "season with salt"), add it to the ingredients.
- If an ingredient has no amount, suggest a typical amount for the stated servings.
In notes, name the ingredients you added and the amounts you suggested, and flag anything that doesn't add up (e.g. a step that uses an ingredient the recipe name or list contradicts).`;

// A recipe described in a few words ("roasted veggies for Leighton: baby
// potatoes, carrots, zucchini, salt, pepper, garlic"). Here writing the
// missing parts is the whole job — the one mode where Claude chooses amounts,
// temperatures and times — so notes must say what it chose.
const DESCRIBED_INTRO = `Here is a short description of a recipe someone wants in their recipe app. Write the complete recipe from it.

- Keep exactly the dish, ingredients and seasonings they named; don't swap or upgrade them. You may add only what the method genuinely needs and they'd obviously expect (e.g. oil to roast with, salt if they said "seasoned").
- Choose sensible amounts for the servings they mention (4 if they don't say), and real temperatures, times, pan sizes and doneness cues for each step.
- Give it a short, plain name in Title Case that matches what they described (keep a person's name if they used one, e.g. "Leighton's Roasted Veggies").
- Pick the category that fits (a side for a child counts as Snack only if they say snack; otherwise Dinner).
- In notes, briefly say what you chose that they didn't specify (amounts, temperature, time, anything you added).`;

export async function parseRecipe(input: ParseInput, library: LibraryIngredient[]): Promise<ParseResult> {
  if (!process.env.ANTHROPIC_API_KEY) {
    throw new Error("Missing ANTHROPIC_API_KEY — add it to .env.local to use recipe import.");
  }
  const text = input.text?.trim() ?? "";
  const images = input.images ?? [];
  if (!text && images.length === 0) throw new Error("Nothing to parse — give me a link, some text, or a photo.");

  const client = new Anthropic();

  const content: Anthropic.ContentBlockParam[] = [];
  for (const img of images) {
    content.push({ type: "image", source: { type: "base64", media_type: img.mediaType, data: img.data } });
  }
  const intro =
    input.sourceKind === "handwritten"
      ? HANDWRITTEN_INTRO
      : input.sourceKind === "described"
      ? DESCRIBED_INTRO
      : input.sourceKind === "instagram"
      ? "Here is the caption of an Instagram post. Extract the recipe from it."
      : input.sourceKind === "web"
        ? "Here is the text of a recipe web page. Extract the recipe from it."
        : images.length > 0 && !text
          ? "Extract the recipe from the attached photo(s)."
          : "Extract the recipe from the following.";
  content.push({ type: "text", text: text ? `${intro}\n\n${text}` : intro });

  const response = await client.messages.parse({
    model: MODEL,
    max_tokens: 16000,
    system: [{ type: "text", text: systemPrompt(library), cache_control: { type: "ephemeral" } }],
    messages: [{ role: "user", content }],
    output_config: { format: zodOutputFormat(RecipeDraft) },
  });

  if (response.stop_reason === "refusal") {
    throw new Error("Claude declined to process that source.");
  }
  const draft = response.parsed_output;
  if (!draft) throw new Error("Couldn't read a recipe out of that. Try a screenshot or paste the text.");
  if (!draft.name.trim() || draft.ingredients.every((i) => i.kind === "section")) {
    throw new Error("That didn't contain a recipe with ingredients. Try a screenshot or paste the text.");
  }

  return { payload: draftToPayload(draft, library, input.sourceUrl ?? null), notes: draft.notes.trim() };
}
