"use server";

import { generateId, shoppingKey } from "@/lib/helpers";
import { createAdminClient } from "@/lib/supabase/server";
import { copyRemoteRecipeImage, isStoredRecipeImage, storeRecipeImage } from "@/lib/server/recipe-images";
import type {
  LibraryIngredient,
  Recipe,
  RecipeImportPayload,
  ShoppingItem,
  ShoppingRegular,
  WeekBucket,
  WeekItem,
} from "@/lib/types";

type RecipeRow = {
  id: string;
  name: string;
  category: string;
  servings: number;
  ingredients: Recipe["ingredients"];
  instructions: string;
  source_url: string | null;
  prep_steps: string | null;
  image_url: string | null;
};

function rowToRecipe(row: RecipeRow): Recipe {
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    servings: row.servings,
    ingredients: row.ingredients,
    instructions: row.instructions,
    sourceUrl: row.source_url ?? null,
    prepSteps: row.prep_steps ?? "",
    imageUrl: row.image_url ?? null,
  };
}

function rowToShoppingItem(row: {
  id: string;
  name: string;
  quantity: number | string;
  unit: string;
  recipe_names: string[] | null;
  checked: boolean;
  have: boolean;
  source: string;
  section?: string | null;
  buy_label?: string | null;
  buy_size?: number | string | null;
  buy_size_unit?: string | null;
}): ShoppingItem {
  return {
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
  };
}

export async function saveRecipeAction(recipe: Recipe): Promise<Recipe> {
  const supabase = createAdminClient();
  const payload = {
    name: recipe.name,
    category: recipe.category,
    servings: Number(recipe.servings) || 1,
    ingredients: recipe.ingredients,
    instructions: recipe.instructions,
    source_url: recipe.sourceUrl?.trim() || null,
    prep_steps: recipe.prepSteps ?? "",
    // Only written when the caller says something about the photo, so a
    // save that doesn't know about it (e.g. a tidy-up) can't wipe it.
    ...(recipe.imageUrl !== undefined ? { image_url: recipe.imageUrl || null } : {}),
  };

  const query = recipe.id
    ? supabase.from("recipes").update(payload).eq("id", recipe.id)
    : supabase.from("recipes").insert(payload);

  const { data, error } = await query.select().single<RecipeRow>();
  if (error || !data) throw new Error(error?.message || "Failed to save recipe.");

  return rowToRecipe(data);
}

export async function deleteRecipeAction(id: string): Promise<void> {
  const supabase = createAdminClient();
  const { error } = await supabase.from("recipes").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

export async function syncShoppingListAction(
  items: ShoppingItem[]
): Promise<ShoppingItem[]> {
  const supabase = createAdminClient();

  // A rebuild recreates every recipe row, so carry over what's already been
  // checked off, marked "have", or edited for this list (matched by name +
  // unit). Otherwise editing
  // a recipe mid-shop would uncheck everything and bring back what's on hand.
  const { data: previous, error: previousError } = await supabase
    .from("shopping_list_items")
    .select("name, unit, checked, have, section, buy_label, buy_size, buy_size_unit")
    .eq("source", "recipe");
  if (previousError) throw new Error(previousError.message);
  const previousState = new Map((previous || []).map((row) => [shoppingKey(row.name, row.unit), row]));

  // Only wipe recipe-derived items — manually/quick-added items are left
  // alone so rebuilding the list from the week doesn't erase them.
  const { error: deleteError } = await supabase
    .from("shopping_list_items")
    .delete()
    .eq("source", "recipe");
  if (deleteError) throw new Error(deleteError.message);

  if (items.length > 0) {
    const payload = items.map((item) => {
      const prev = previousState.get(shoppingKey(item.name, item.unit));
      return {
        name: item.name,
        quantity: item.quantity,
        unit: item.unit,
        recipe_names: item.recipes,
        checked: prev?.checked ?? item.checked,
        have: prev?.have ?? item.have,
        section: prev?.section ?? null,
        buy_label: prev?.buy_label ?? null,
        buy_size: prev?.buy_size ?? null,
        buy_size_unit: prev?.buy_size_unit ?? null,
        source: "recipe",
      };
    });

    const { error: insertError } = await supabase.from("shopping_list_items").insert(payload);
    if (insertError) throw new Error(insertError.message);
  }

  const { data, error } = await supabase.from("shopping_list_items").select("*").order("name");
  if (error) throw new Error(error.message);

  return (data || []).map(rowToShoppingItem);
}

export async function addManualShoppingItemAction(name: string): Promise<ShoppingItem> {
  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("shopping_list_items")
    .insert({ name: name.trim(), quantity: 1, unit: "", recipe_names: [], checked: false, source: "manual" })
    .select()
    .single();
  if (error || !data) throw new Error(error?.message || "Failed to add item.");
  return rowToShoppingItem(data);
}

export async function toggleShoppingItemAction(
  id: string,
  checked: boolean
): Promise<void> {
  const supabase = createAdminClient();
  const { error } = await supabase
    .from("shopping_list_items")
    .update({ checked })
    .eq("id", id);
  if (error) throw new Error(error.message);
}

// "Have it" / "Need it": moves an item off or back onto the to-buy list.
// Either way it starts unchecked.
export async function setShoppingItemHaveAction(id: string, have: boolean): Promise<void> {
  const supabase = createAdminClient();
  const { error } = await supabase
    .from("shopping_list_items")
    .update({ have, checked: false })
    .eq("id", id);
  if (error) throw new Error(error.message);
}

// Bought items leave the list. Hand-added and regular ones are deleted
// outright; recipe ones become "have" instead, since a rebuild would
// otherwise put them back.
export async function clearCheckedShoppingItemsAction(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const supabase = createAdminClient();
  const { error: deleteError } = await supabase
    .from("shopping_list_items")
    .delete()
    .in("id", ids)
    .in("source", ["manual", "regular"]);
  if (deleteError) throw new Error(deleteError.message);
  const { error: updateError } = await supabase
    .from("shopping_list_items")
    .update({ have: true, checked: false })
    .in("id", ids)
    .eq("source", "recipe");
  if (updateError) throw new Error(updateError.message);
}

// The ingredients table still carries the old macro/unit-conversion
// columns (all with defaults); only the columns below are read or written.
type IngredientLibraryRow = {
  id: string;
  name: string;
  pantry_staple: boolean;
  section: string | null;
  buy_label: string | null;
  buy_size: number | string | null;
  buy_size_unit: string | null;
};

// Shopping fields left undefined are left untouched on update, so a quick
// edit (the pantry toggle, a rename) never wipes them.
type LibraryIngredientInput = {
  name: string;
  pantryStaple: boolean;
  section?: string | null;
  buyLabel?: string | null;
  buySize?: number | null;
  buySizeUnit?: string | null;
};

function rowToLibraryIngredient(row: IngredientLibraryRow): LibraryIngredient {
  return {
    id: row.id,
    name: row.name,
    pantryStaple: Boolean(row.pantry_staple),
    section: row.section ?? null,
    buyLabel: row.buy_label ?? null,
    buySize: row.buy_size == null ? null : Number(row.buy_size),
    buySizeUnit: row.buy_size_unit ?? null,
  };
}

function libraryIngredientPayload(input: LibraryIngredientInput) {
  // A buy size only means something with all three parts.
  const hasBuy = input.buyLabel !== undefined || input.buySize !== undefined || input.buySizeUnit !== undefined;
  const buyComplete = !!(input.buyLabel?.trim() && input.buySize && input.buySize > 0 && input.buySizeUnit);
  return {
    pantry_staple: input.pantryStaple,
    ...(input.section !== undefined ? { section: input.section || null } : {}),
    ...(hasBuy
      ? {
          buy_label: buyComplete ? input.buyLabel!.trim() : null,
          buy_size: buyComplete ? input.buySize : null,
          buy_size_unit: buyComplete ? input.buySizeUnit : null,
        }
      : {}),
  };
}

export async function saveLibraryIngredientAction(
  input: LibraryIngredientInput
): Promise<LibraryIngredient> {
  const supabase = createAdminClient();
  const name = input.name.trim();
  const payload = libraryIngredientPayload(input);

  const { data: existing, error: findError } = await supabase
    .from("ingredients")
    .select("*")
    .ilike("name", name)
    .maybeSingle<IngredientLibraryRow>();
  if (findError) throw new Error(findError.message);

  const query = existing
    ? supabase.from("ingredients").update(payload).eq("id", existing.id)
    : supabase.from("ingredients").insert({ name, ...payload });

  const { data, error } = await query.select().single<IngredientLibraryRow>();
  if (error || !data) throw new Error(error?.message || "Failed to save ingredient.");

  return rowToLibraryIngredient(data);
}

export async function updateLibraryIngredientAction(
  id: string,
  input: LibraryIngredientInput
): Promise<LibraryIngredient> {
  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("ingredients")
    .update({ name: input.name.trim(), ...libraryIngredientPayload(input) })
    .eq("id", id)
    .select()
    .single<IngredientLibraryRow>();
  if (error || !data) throw new Error(error?.message || "Failed to update ingredient.");

  return rowToLibraryIngredient(data);
}

export async function deleteLibraryIngredientAction(id: string): Promise<void> {
  const supabase = createAdminClient();
  const { error } = await supabase.from("ingredients").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

// Imports a recipe payload (from the in-app Claude parser or a hand-written
// JSON upload): creates any brand-new library ingredients first, resolves
// the recipe's newIngredientRef placeholders to their real ids, then saves
// the recipe — all in one call so the two can't end up half-done relative
// to each other (see RecipeImportPayload).
// An import carries the source page's own photo URL; copy it into our
// storage so it outlives the original. undefined = leave the photo alone.
async function resolveImportImage(url: string | null | undefined): Promise<string | undefined> {
  if (!url) return undefined;
  if (isStoredRecipeImage(url)) return url;
  return (await copyRemoteRecipeImage(url)) ?? undefined;
}

// A photo picked in the recipe editor (already shrunk client-side). Returns
// its public URL; the editor saves that onto the recipe with the rest.
export async function uploadRecipeImageAction(formData: FormData): Promise<string> {
  const file = formData.get("image");
  if (!(file instanceof File)) throw new Error("No image was sent.");
  return storeRecipeImage(await file.arrayBuffer(), file.type);
}

export async function importRecipeAction(
  payload: RecipeImportPayload
): Promise<{ recipe: Recipe; newIngredients: LibraryIngredient[] }> {
  const refToId = new Map<string, string>();
  const createdIngredients: LibraryIngredient[] = [];

  for (const newIng of payload.newIngredients) {
    const saved = await saveLibraryIngredientAction({
      name: newIng.name,
      pantryStaple: newIng.pantryStaple ?? false,
      section: newIng.section ?? null,
      buyLabel: newIng.buyLabel ?? null,
      buySize: newIng.buySize ?? null,
      buySizeUnit: newIng.buySizeUnit ?? null,
    });
    refToId.set(newIng.ref, saved.id);
    createdIngredients.push(saved);
  }

  // Never trust the payload's own "id" values as unique — a hand-written
  // file has no way to guarantee that, and a
  // collision (seen in practice: multiple rows with id null) breaks React's
  // key uniqueness once rendered. Every other way of creating an ingredient
  // row in this app calls generateId() itself rather than accepting a
  // caller-supplied id; imported rows get the same treatment here.
  const ingredients: Recipe["ingredients"] = payload.recipe.ingredients.map((ing) => {
    const { newIngredientRef, ...rest } = ing;
    const resolvedLibraryId = newIngredientRef ? refToId.get(newIngredientRef) ?? null : ing.libraryId ?? null;
    return { ...rest, id: generateId(), libraryId: resolvedLibraryId };
  });

  const recipe = await saveRecipeAction({
    id: payload.recipe.id ?? "",
    name: payload.recipe.name,
    category: payload.recipe.category,
    servings: payload.recipe.servings,
    instructions: payload.recipe.instructions,
    ingredients,
    sourceUrl: payload.recipe.sourceUrl ?? null,
    prepSteps: payload.recipe.prepSteps ?? "",
    imageUrl: await resolveImportImage(payload.recipe.imageUrl),
  });

  return { recipe, newIngredients: createdIngredients };
}

// ---------- "This week" buckets ----------

export async function addWeekItemAction(bucket: WeekBucket, recipeId: string): Promise<WeekItem> {
  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("week_items")
    .upsert({ bucket, recipe_id: recipeId }, { onConflict: "bucket,recipe_id" })
    .select()
    .single();
  if (error || !data) throw new Error(error?.message || "Couldn't add that recipe to the week.");
  return { id: data.id, bucket: data.bucket, recipeId: data.recipe_id };
}

export async function removeWeekItemAction(id: string): Promise<void> {
  const supabase = createAdminClient();
  const { error } = await supabase.from("week_items").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

// Clears the week's buckets and the recipe-derived shopping items, then puts
// this week's regulars on the list. Items added by hand ("manual") are left
// alone — same rule as a list rebuild — unless they were marked "have",
// which only ever meant this week.
export async function startNewWeekAction(): Promise<ShoppingItem[]> {
  const supabase = createAdminClient();
  const { error: weekError } = await supabase.from("week_items").delete().not("id", "is", null);
  if (weekError) throw new Error(weekError.message);
  const { error: listError } = await supabase
    .from("shopping_list_items")
    .delete()
    .or("source.eq.recipe,source.eq.regular,have.eq.true");
  if (listError) throw new Error(listError.message);
  return addRegularsToShoppingListAction();
}

// Removes everything from the shopping list. A rebuild from the week brings
// the recipe items back.
export async function clearShoppingListAction(): Promise<void> {
  const supabase = createAdminClient();
  const { error } = await supabase.from("shopping_list_items").delete().not("id", "is", null);
  if (error) throw new Error(error.message);
}

// ---------- Editing a shopping list line ----------

export type ShoppingLineEdit = {
  name: string;
  section: string | null;
  buyLabel: string | null;
  buySize: number | null;
  buySizeUnit: string | null;
};

function cleanBuy(edit: ShoppingLineEdit) {
  const complete = !!(edit.buyLabel?.trim() && edit.buySize && edit.buySize > 0 && edit.buySizeUnit);
  return {
    buy_label: complete ? edit.buyLabel!.trim() : null,
    buy_size: complete ? edit.buySize : null,
    buy_size_unit: complete ? edit.buySizeUnit : null,
  };
}

// "Just this list": renames the line's rows and gives them their own
// section and buy size, leaving the ingredient library alone.
export async function editShoppingItemsAction(ids: string[], edit: ShoppingLineEdit): Promise<ShoppingItem[]> {
  const name = edit.name.trim();
  if (!name || ids.length === 0) throw new Error("Nothing to save.");
  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("shopping_list_items")
    .update({ name, section: edit.section || null, ...cleanBuy(edit) })
    .in("id", ids)
    .select();
  if (error) throw new Error(error.message);
  return (data || []).map(rowToShoppingItem);
}

// "Ingredient library": saves the name, section and buy size on the library
// ingredient so every future list uses them — creating the ingredient if the
// line had none (a hand-typed item). A rename also renames the ingredient in
// every recipe linked to it. The line's own overrides are cleared, since the
// library now says the same thing.
export async function saveShoppingLineToLibraryAction(
  ids: string[],
  edit: ShoppingLineEdit,
  libraryId: string | null
): Promise<{ ingredient: LibraryIngredient; items: ShoppingItem[]; recipes: Recipe[] } | { error: string }> {
  const name = edit.name.trim();
  if (!name) return { error: "Give it a name." };
  const supabase = createAdminClient();
  const fields = { section: edit.section || null, ...cleanBuy(edit) };

  let ingredient: LibraryIngredient;
  let previousName: string | null = null;
  if (libraryId) {
    const { data: existing, error: findError } = await supabase
      .from("ingredients")
      .select("name")
      .eq("id", libraryId)
      .single();
    if (findError || !existing) throw new Error(findError?.message || "That ingredient no longer exists.");
    previousName = existing.name;
    const { data, error } = await supabase
      .from("ingredients")
      .update({ name, ...fields })
      .eq("id", libraryId)
      .select()
      .single<IngredientLibraryRow>();
    // Returned rather than thrown: production hides thrown messages.
    if (error?.code === "23505") return { error: `There's already an ingredient called “${name}”.` };
    if (error || !data) throw new Error(error?.message || "Couldn't save.");
    ingredient = rowToLibraryIngredient(data);
  } else {
    ingredient = await saveLibraryIngredientAction({
      name,
      pantryStaple: false,
      section: fields.section,
      buyLabel: fields.buy_label,
      buySize: fields.buy_size,
      buySizeUnit: fields.buy_size_unit,
    });
  }

  // Keep recipes in step with a rename, so the next rebuild uses the new name.
  const changedRecipes: Recipe[] = [];
  if (previousName !== null && previousName !== ingredient.name) {
    const { data: recipeRows, error } = await supabase.from("recipes").select("*");
    if (error) throw new Error(error.message);
    for (const row of (recipeRows || []) as RecipeRow[]) {
      let touched = false;
      const ingredients = row.ingredients.map((ing) => {
        if (ing.isSectionHeader || ing.libraryId !== ingredient.id || ing.name === ingredient.name) return ing;
        touched = true;
        return { ...ing, name: ingredient.name };
      });
      if (!touched) continue;
      const { data: saved, error: saveError } = await supabase
        .from("recipes")
        .update({ ingredients })
        .eq("id", row.id)
        .select()
        .single<RecipeRow>();
      if (saveError || !saved) throw new Error(saveError?.message || "Couldn't update a recipe.");
      changedRecipes.push(rowToRecipe(saved));
    }
  }

  const { data: items, error: itemsError } = await supabase
    .from("shopping_list_items")
    .update({ name: ingredient.name, section: null, buy_label: null, buy_size: null, buy_size_unit: null })
    .in("id", ids)
    .select();
  if (itemsError) throw new Error(itemsError.message);

  return { ingredient, items: (items || []).map(rowToShoppingItem), recipes: changedRecipes };
}

// ---------- Weekly regulars ----------

export async function addShoppingRegularAction(name: string): Promise<ShoppingRegular> {
  const supabase = createAdminClient();
  const { data, error } = await supabase.from("shopping_regulars").insert({ name: name.trim() }).select().single();
  if (error || !data) throw new Error(error?.message || "Couldn't add that regular.");
  return { id: data.id, name: data.name };
}

export async function removeShoppingRegularAction(id: string): Promise<void> {
  const supabase = createAdminClient();
  const { error } = await supabase.from("shopping_regulars").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

// Puts every regular that isn't already on the to-buy list onto it, and
// returns the whole list.
export async function addRegularsToShoppingListAction(): Promise<ShoppingItem[]> {
  const supabase = createAdminClient();
  const [{ data: regulars, error: regError }, { data: current, error: curError }] = await Promise.all([
    supabase.from("shopping_regulars").select("name").order("created_at"),
    supabase.from("shopping_list_items").select("name, have"),
  ]);
  if (regError) throw new Error(regError.message);
  if (curError) throw new Error(curError.message);
  const onList = new Set((current || []).filter((row) => !row.have).map((row) => row.name.trim().toLowerCase()));
  const toAdd = (regulars || []).filter((r) => !onList.has(r.name.trim().toLowerCase()));
  if (toAdd.length > 0) {
    const { error } = await supabase.from("shopping_list_items").insert(
      toAdd.map((r) => ({ name: r.name.trim(), quantity: 1, unit: "", recipe_names: [], checked: false, source: "regular" }))
    );
    if (error) throw new Error(error.message);
  }
  const { data, error } = await supabase.from("shopping_list_items").select("*").order("name");
  if (error) throw new Error(error.message);
  return (data || []).map(rowToShoppingItem);
}
