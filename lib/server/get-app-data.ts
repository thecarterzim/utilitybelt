import { createAdminClient } from "@/lib/supabase/server";
import type { LibraryIngredient, Recipe, ShoppingItem, ShoppingRegular, WeekItem } from "@/lib/types";

export async function getAppData() {
  const supabase = createAdminClient();

  const [recipesRes, shoppingRes, ingredientsRes, weekRes, regularsRes] = await Promise.all([
    supabase.from("recipes").select("*").order("name"),
    supabase.from("shopping_list_items").select("*").order("name"),
    supabase.from("ingredients").select("*").order("name"),
    supabase.from("week_items").select("*").order("position").order("created_at"),
    supabase.from("shopping_regulars").select("id, name").order("created_at"),
  ]);

  const initialRecipes: Recipe[] = (recipesRes.data || []).map((r) => ({
    id: r.id,
    name: r.name,
    category: r.category,
    servings: r.servings,
    ingredients: r.ingredients,
    instructions: r.instructions,
    sourceUrl: r.source_url ?? null,
    prepSteps: r.prep_steps ?? "",
    imageUrl: r.image_url ?? null,
  }));

  const initialShoppingList: ShoppingItem[] = (shoppingRes.data || []).map((row) => ({
    id: row.id,
    name: row.name,
    quantity: Number(row.quantity) || 0,
    unit: row.unit,
    recipes: row.recipe_names || [],
    checked: row.checked,
    have: Boolean(row.have),
    source: row.source === "manual" || row.source === "regular" ? row.source : "recipe",
    section: row.section ?? null,
    buyLabel: row.buy_label ?? null,
    buySize: row.buy_size == null ? null : Number(row.buy_size),
    buySizeUnit: row.buy_size_unit ?? null,
  }));

  const initialIngredientLibrary: LibraryIngredient[] = (ingredientsRes.data || []).map((row) => ({
    id: row.id,
    name: row.name,
    pantryStaple: Boolean(row.pantry_staple),
    section: row.section ?? null,
    buyLabel: row.buy_label ?? null,
    buySize: row.buy_size == null ? null : Number(row.buy_size),
    buySizeUnit: row.buy_size_unit ?? null,
  }));

  const initialWeekItems: WeekItem[] = (weekRes.data || []).map((row) => ({
    id: row.id,
    bucket: row.bucket,
    recipeId: row.recipe_id,
  }));

  // Empty (not an error) before the regulars migration has run.
  const initialRegulars: ShoppingRegular[] = (regularsRes.data || []).map((row) => ({ id: row.id, name: row.name }));

  return {
    initialRecipes,
    initialRegulars,
    initialShoppingList,
    initialIngredientLibrary,
    initialWeekItems,
  };
}
