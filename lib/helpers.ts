import type { Ingredient, LibraryIngredient, Recipe, ShoppingItem, WeekItem } from "./types";

export function generateId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

// Used by Recipe Detail's serving-size multiplier and by Cooking Mode's
// ingredient checklist (launched with that same multiplier) to show a scaled
// quantity without touching the recipe's stored data. Non-numeric amounts
// ("a pinch") pass through unscaled since there's nothing to multiply.
export function scaleQuantityDisplay(quantity: string, multiplier: number): string {
  if (multiplier === 1) return quantity;
  const num = parseFloat(quantity);
  if (Number.isNaN(num)) return quantity;
  const scaled = Math.round(num * multiplier * 100) / 100;
  return String(scaled);
}

export function emptyIngredient(): Ingredient {
  return {
    id: generateId(),
    name: "",
    quantity: "",
    unit: "g",
    libraryId: null,
    isFlex: false,
    flexDefault: false,
  };
}

export function emptySectionHeader(): Ingredient {
  return {
    id: generateId(),
    name: "",
    quantity: "",
    unit: "g",
    libraryId: null,
    isFlex: false,
    flexDefault: false,
    isSectionHeader: true,
  };
}

export function hasFlexIngredients(recipe: Recipe): boolean {
  return (recipe.ingredients || []).some((i) => i.isFlex);
}

export function defaultFlexIds(recipe: Recipe): string[] {
  return (recipe.ingredients || []).filter((i) => i.isFlex && i.flexDefault).map((i) => i.id);
}

export function emptyRecipe(): Recipe {
  return {
    id: "",
    name: "",
    category: "Dinner",
    servings: 4,
    ingredients: [emptyIngredient()],
    instructions: "",
    sourceUrl: null,
    prepSteps: "",
  };
}

// A single line of `Recipe.instructions`. A line may start with one or more
// bracketed, comma-separated category tags — e.g. "[SAUCE] Whisk together…"
// — matched case-insensitively against ingredient section titles. Tags are
// always stripped from `text`; no tags means an empty `categories` array.
export type InstructionStep = {
  text: string;
  categories: string[];
};

const STEP_TAG_RE = /^\[([^\]]+)\]\s*/;

export function parseInstructionSteps(instructions: string): InstructionStep[] {
  return (instructions || "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => {
      const match = line.match(STEP_TAG_RE);
      if (!match) return { text: line, categories: [] };
      const categories = match[1]
        .split(",")
        .map((c) => c.trim().toUpperCase())
        .filter(Boolean);
      return { text: line.slice(match[0].length).trim(), categories };
    });
}

// Splits a flat ingredient list into groups at each `isSectionHeader` entry,
// the same grouping Recipe Detail's ingredient table already renders — used
// by Cooking Mode to match a step's category tags to the section they refer
// to. A leading run of ingredients before any header comes back as a group
// with `title: null`; empty groups (two headers back to back) are dropped.
export type IngredientSection = {
  key: string;
  title: string | null;
  items: Ingredient[];
};

export function groupIngredientsBySection(ingredients: Ingredient[]): IngredientSection[] {
  const groups: IngredientSection[] = [{ key: "default", title: null, items: [] }];
  ingredients.forEach((ing) => {
    if (ing.isSectionHeader) {
      groups.push({ key: ing.id, title: ing.name?.trim() || null, items: [] });
    } else {
      groups[groups.length - 1].items.push(ing);
    }
  });
  return groups.filter((g) => g.items.length > 0);
}

// Maps each ingredient section to the first step that tags it, so Cooking
// Mode can tell whether a section is "done" (its step already passed),
// "current" (matches the active step), or "upcoming" relative to wherever
// the cook is. Sections with no matching step (untagged, e.g. a leading
// ungrouped run of ingredients) are left out of the map — those are always
// shown rather than gated by step progress.
export function sectionStepIndex(
  sections: IngredientSection[],
  steps: InstructionStep[]
): Map<string, number> {
  const map = new Map<string, number>();
  for (const section of sections) {
    if (!section.title) continue;
    const upper = section.title.toUpperCase();
    const idx = steps.findIndex((s) => s.categories.includes(upper));
    if (idx !== -1) map.set(section.key, idx);
  }
  return map;
}

// Shopping list lines are merged by name + unit, so "2 cup Lentils" from two
// recipes becomes one line. The same key carries checked/have state across a
// rebuild, since a rebuild recreates every recipe-derived row.
export function shoppingKey(name: string, unit: string): string {
  return name.trim().toLowerCase() + "|" + (unit || "");
}

// The shopping list builds from "This week": every bucket, every recipe in
// it, once each. Pantry staples are skipped; flex ingredients use the
// recipe's own defaults since a week bucket has no per-occurrence choice.
export function buildShoppingItems(
  weekItems: WeekItem[],
  recipes: Recipe[],
  library: LibraryIngredient[]
): ShoppingItem[] {
  const map: Record<string, { name: string; unit: string; quantity: number; recipes: Set<string> }> = {};

  const seen = new Set<string>();
  weekItems.forEach((item) => {
    if (seen.has(item.recipeId)) return;
    seen.add(item.recipeId);
    const recipe = recipes.find((r) => r.id === item.recipeId);
    if (!recipe) return;
    (recipe.ingredients || []).forEach((ing) => {
      if (ing.isSectionHeader) return;
      if (!ing.name || !ing.name.trim()) return;
      const linkedLibraryEntry = ing.libraryId ? library.find((l) => l.id === ing.libraryId) : null;
      if (linkedLibraryEntry?.pantryStaple) return;
      if (ing.isFlex && !ing.flexDefault) return;
      const key = shoppingKey(ing.name, ing.unit);
      if (!map[key]) {
        map[key] = { name: ing.name.trim(), unit: ing.unit || "", quantity: 0, recipes: new Set() };
      }
      map[key].quantity += parseFloat(ing.quantity) || 0;
      map[key].recipes.add(recipe.name);
    });
  });

  return Object.values(map)
    .map((item) => ({
      id: generateId(),
      name: item.name,
      unit: item.unit,
      quantity: item.quantity,
      recipes: Array.from(item.recipes),
      checked: false,
      have: false,
      source: "recipe" as const,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

// A recipe typed into the form, written out as plain text for the importer
// to tidy up — the same path a pasted recipe takes. Flexible ingredients get
// a marker the importer reads back (see lib/server/parse-recipe.ts).
export function recipeToText(recipe: Recipe): string {
  const lines = [
    `Recipe name: ${recipe.name.trim()}`,
    `Category: ${recipe.category}`,
    `Servings: ${recipe.servings}`,
    "",
    "Ingredients:",
  ];
  for (const ing of recipe.ingredients) {
    if (ing.isSectionHeader) {
      lines.push("", ing.name.trim() ? `${ing.name.trim()}:` : "---");
      continue;
    }
    if (!ing.name.trim()) continue;
    const amount = ing.quantity.trim() ? `${ing.quantity.trim()} ${ing.unit} ` : "";
    const flex = ing.isFlex ? (ing.flexDefault ? " [flexible]" : " [flexible, off by default]") : "";
    lines.push(`- ${amount}${ing.name.trim()}${flex}`);
  }
  lines.push("", "Instructions:", recipe.instructions.trim() || "(none written)");
  if (recipe.prepSteps?.trim()) lines.push("", "Prep ahead:", recipe.prepSteps.trim());
  return lines.join("\n");
}

// Which social platform a recipe came from, for the photo badge and the
// "TikTok first" sort. Null for blogs, Trader Joe's, or no source.
export function socialSource(url: string | null | undefined): "TikTok" | "Instagram" | null {
  if (!url) return null;
  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    if (host === "tiktok.com" || host.endsWith(".tiktok.com")) return "TikTok";
    if (host === "instagram.com" || host.endsWith(".instagram.com")) return "Instagram";
  } catch {}
  return null;
}
