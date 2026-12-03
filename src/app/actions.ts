"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/supabase/server";
import { upsertItem } from "@/lib/items";
import { generateRecommendations } from "@/lib/recommend";
import { resetEmptyTags, tagUntaggedItems } from "@/lib/tags";
import { importRows } from "@/lib/import-rows";
import type { ImportRow } from "@/lib/importers";
import type { SearchResult } from "@/lib/types";

type Status = "gusta" | "pendiente" | "descartado";

const validRating = (r: number | null) =>
  r === null || (Number.isInteger(r) && r >= 1 && r <= 5);

function refresh() {
  revalidatePath("/");
  revalidatePath("/gustos");
  revalidatePath("/pendientes");
  revalidatePath("/red");
}

/** Agrega una obra buscada a tus gustos (con puntaje) o a pendientes. */
export async function addItem(result: SearchResult, rating: number | null, status: Status = "gusta") {
  if (!validRating(rating)) throw new Error("Puntaje inválido");
  const { supabase, user } = await requireUser();
  const itemId = await upsertItem(supabase, result);
  const { error } = await supabase.from("user_items").upsert({
    user_id: user.id,
    item_id: itemId,
    rating,
    status,
    updated_at: new Date().toISOString(),
  });
  if (error) throw new Error(error.message);
  refresh();
}

/** Cambia el puntaje. Puntuar algo lo pasa a "gusta" (por ejemplo, desde pendientes). */
export async function setRating(itemId: string, rating: number) {
  if (!validRating(rating)) throw new Error("Puntaje inválido");
  const { supabase, user } = await requireUser();
  const { error } = await supabase.from("user_items").upsert({
    user_id: user.id,
    item_id: itemId,
    rating,
    status: "gusta",
    updated_at: new Date().toISOString(),
  });
  if (error) throw new Error(error.message);
  refresh();
}

export async function removeItem(itemId: string) {
  const { supabase, user } = await requireUser();
  const { error } = await supabase
    .from("user_items")
    .delete()
    .eq("user_id", user.id)
    .eq("item_id", itemId);
  if (error) throw new Error(error.message);
  refresh();
}

/**
 * Feedback sobre una recomendación:
 * - "visto" + puntaje: pasa a tus gustos con ese puntaje
 * - "pendiente": va a tu lista de pendientes
 * - "no_interesa": queda descartada y no se vuelve a recomendar
 */
export async function recFeedback(
  recId: string,
  feedback: "visto" | "pendiente" | "no_interesa",
  rating: number | null = null,
) {
  if (!validRating(rating)) throw new Error("Puntaje inválido");
  const { supabase, user } = await requireUser();
  const { data: rec, error } = await supabase
    .from("recommendations")
    .update({ feedback })
    .eq("id", recId)
    .eq("user_id", user.id)
    .select("item_id")
    .single();
  if (error || !rec) throw new Error(error?.message ?? "Recomendación no encontrada");

  const status: Status =
    feedback === "visto" ? "gusta" : feedback === "pendiente" ? "pendiente" : "descartado";
  const { error: upError } = await supabase.from("user_items").upsert({
    user_id: user.id,
    item_id: rec.item_id,
    rating: feedback === "visto" ? rating : null,
    status,
    updated_at: new Date().toISOString(),
  });
  if (upError) throw new Error(upError.message);
  refresh();
}

export async function requestRecommendations(): Promise<{ error?: string; added?: number }> {
  const { supabase, user } = await requireUser();
  const result = await generateRecommendations(supabase, user.id);
  refresh();
  return result;
}

/** Taggea un lote de obras sin rasgos (modelo chico). Lo llama la pantalla Mi red. */
export async function ensureTags(): Promise<{ tagged: number; remaining: number; error?: string }> {
  const { supabase, user } = await requireUser();
  const res = await tagUntaggedItems(supabase, user.id);
  if (res.tagged > 0) revalidatePath("/red");
  return res;
}

/** Vuelve a poner en cola de análisis las obras que te gustan y quedaron sin rasgos ([]). */
export async function retagEmpty(): Promise<{ reset: number }> {
  const { supabase, user } = await requireUser();
  return { reset: await resetEmptyTags(supabase, user.id) };
}

/** Importa un lote de filas de Letterboxd/Goodreads (el navegador manda de a 20). */
export async function importBatch(rows: ImportRow[]): Promise<{ imported: number; notFound: string[] }> {
  if (!Array.isArray(rows)) throw new Error("Datos inválidos");
  const { supabase, user } = await requireUser();
  const res = await importRows(supabase, user.id, rows);
  refresh();
  return res;
}
