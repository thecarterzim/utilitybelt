import { SHOPPING_SECTIONS, type ShoppingSection } from "./constants";
import type { LibraryIngredient, Recipe, ShoppingItem, WeekItem } from "./types";

// Shopping list display: groups the stored list rows (one per name + unit)
// into one line per ingredient, sorted into Trader Joe's sections, with
// both the recipe amount and what to actually buy.

// Units that convert into each other, as multiples of a base unit.
const VOLUME_TSP: Record<string, number> = { tsp: 1, tbsp: 3, cup: 48, ml: 0.202884, l: 202.884 };
const WEIGHT_G: Record<string, number> = { g: 1, oz: 28.3495, lb: 453.592, kg: 1000 };

function convert(quantity: number, from: string, to: string): number | null {
  if (from === to) return quantity;
  if (from in VOLUME_TSP && to in VOLUME_TSP) return (quantity * VOLUME_TSP[from]) / VOLUME_TSP[to];
  if (from in WEIGHT_G && to in WEIGHT_G) return (quantity * WEIGHT_G[from]) / WEIGHT_G[to];
  return null;
}

function formatNumber(n: number): string {
  return String(Math.round(n * 100) / 100);
}

// "box" → "boxes", "bunch" → "bunches", "bag" → "bags".
export function pluralize(label: string, n: number): string {
  if (n === 1) return label;
  if (/(s|x|z|ch|sh|potato|tomato)$/i.test(label)) return `${label}es`;
  if (/[^aeiou]y$/i.test(label)) return `${label.slice(0, -1)}ies`;
  return `${label}s`;
}

export function libraryByName(library: LibraryIngredient[]): Map<string, LibraryIngredient> {
  return new Map(library.map((l) => [l.name.trim().toLowerCase(), l]));
}

export function sectionFor(entry: LibraryIngredient | undefined): ShoppingSection {
  const s = entry?.section;
  return s && (SHOPPING_SECTIONS as readonly string[]).includes(s) ? (s as ShoppingSection) : "Other";
}

export type ShoppingLine = {
  key: string;
  name: string;
  ids: string[];
  checked: boolean;
  source: ShoppingItem["source"];
  // Recipe amounts as written, e.g. "1 cup + 2 tbsp" (empty for hand-typed).
  recipeAmount: string;
  // What to buy, e.g. "2 cans" (empty when the ingredient has no buy size).
  buyAmount: string;
  recipes: string[];
  section: ShoppingSection;
};

// One line per ingredient name among the given (to-buy) rows.
export function groupShoppingLines(items: ShoppingItem[], library: LibraryIngredient[]): ShoppingLine[] {
  const byName = libraryByName(library);
  const groups = new Map<string, ShoppingItem[]>();
  for (const item of items) {
    const key = item.name.trim().toLowerCase();
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }

  return [...groups.entries()].map(([key, rows]) => {
    const entry = byName.get(key);
    const amounts = rows.filter((r) => r.unit && r.quantity > 0);

    let buyAmount = "";
    if (entry?.buyLabel && entry.buySize && entry.buySizeUnit && amounts.length > 0) {
      let total = 0;
      let allConverted = true;
      for (const r of amounts) {
        const c = convert(r.quantity, r.unit, entry.buySizeUnit);
        if (c === null) allConverted = false;
        else total += c;
      }
      if (total > 0) {
        // Round up to whole packages, forgiving float dust (2.0000001 → 2).
        const n = Math.max(1, Math.ceil(total / entry.buySize - 1e-6));
        buyAmount = `${allConverted ? "" : "≥ "}${n} ${pluralize(entry.buyLabel, n)}`;
      }
    }

    return {
      key,
      name: rows[0].name.trim(),
      ids: rows.map((r) => r.id),
      checked: rows.every((r) => r.checked),
      source: rows.some((r) => r.source === "recipe") ? "recipe" : rows[0].source,
      recipeAmount: amounts.map((r) => `${formatNumber(r.quantity)} ${r.unit}`).join(" + "),
      buyAmount,
      recipes: [...new Set(rows.flatMap((r) => r.recipes || []))],
      section: sectionFor(entry),
    };
  });
}

export function linesBySection(lines: ShoppingLine[]): { section: ShoppingSection; lines: ShoppingLine[] }[] {
  return SHOPPING_SECTIONS.map((section) => ({
    section,
    lines: lines
      .filter((l) => l.section === section)
      .sort((a, b) => Number(a.checked) - Number(b.checked) || a.name.localeCompare(b.name)),
  })).filter((g) => g.lines.length > 0);
}

export type StapleLine = { key: string; name: string; recipes: string[] };

// Pantry staples this week's recipes call for. They never go on the to-buy
// list; the list shows them as a quick "check you have these" section.
export function weekStaples(weekItems: WeekItem[], recipes: Recipe[], library: LibraryIngredient[]): StapleLine[] {
  const byId = new Map(library.map((l) => [l.id, l]));
  const out = new Map<string, StapleLine>();
  const seen = new Set<string>();
  for (const w of weekItems) {
    if (seen.has(w.recipeId)) continue;
    seen.add(w.recipeId);
    const recipe = recipes.find((r) => r.id === w.recipeId);
    if (!recipe) continue;
    for (const ing of recipe.ingredients || []) {
      if (ing.isSectionHeader || !ing.name?.trim()) continue;
      if (ing.isFlex && !ing.flexDefault) continue;
      const entry = ing.libraryId ? byId.get(ing.libraryId) : undefined;
      if (!entry?.pantryStaple) continue;
      const key = entry.name.trim().toLowerCase();
      const line = out.get(key) ?? { key, name: entry.name, recipes: [] };
      if (!line.recipes.includes(recipe.name)) line.recipes.push(recipe.name);
      out.set(key, line);
    }
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}
