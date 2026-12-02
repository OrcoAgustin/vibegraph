import type { SupabaseClient } from "@supabase/supabase-js";
import { ITEM_TYPES, type SearchResult } from "./types";

/** Guarda la obra si no existe (por fuente + id externo) y devuelve su id. */
export async function upsertItem(supabase: SupabaseClient, r: SearchResult): Promise<string> {
  if (!ITEM_TYPES.includes(r.type) || !r.title || !r.source || !r.external_id) {
    throw new Error("Obra inválida");
  }
  const row = {
    type: r.type,
    title: r.title.slice(0, 300),
    subtitle: r.subtitle?.slice(0, 300) ?? null,
    year: r.year,
    image_url: r.image_url,
    source: r.source,
    external_id: r.external_id,
  };
  const { error } = await supabase
    .from("items")
    .upsert(row, { onConflict: "source,external_id", ignoreDuplicates: true });
  if (error) throw new Error(error.message);

  const { data, error: selError } = await supabase
    .from("items")
    .select("id")
    .eq("source", r.source)
    .eq("external_id", r.external_id)
    .single();
  if (selError || !data) throw new Error(selError?.message ?? "No se encontró la obra");
  return data.id as string;
}
