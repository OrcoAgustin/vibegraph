import type { SupabaseClient } from "@supabase/supabase-js";
import type { ImportRow } from "./importers";
import { upsertItem } from "./items";
import { cleanTitleForSearch, pickBestMatch } from "./match";
import { searchItems } from "./search";
import { ITEM_TYPES, type ItemType, type SearchResult } from "./types";

export const IMPORT_CHUNK = 20;
const CONCURRENCY = 5;

type SearchFn = (type: ItemType, q: string) => Promise<SearchResult[]>;

function validRow(r: ImportRow): boolean {
  return (
    !!r &&
    ITEM_TYPES.includes(r.type) &&
    typeof r.title === "string" &&
    r.title.length > 0 &&
    r.title.length < 400 &&
    (r.rating === null || (Number.isInteger(r.rating) && r.rating >= 1 && r.rating <= 5)) &&
    (r.status === "gusta" || r.status === "pendiente")
  );
}

/** Corre fn sobre items con como mucho `limit` en paralelo. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

/**
 * Importa un lote de filas: busca cada obra en su API, la guarda y la agrega a tus gustos.
 * No pisa lo que ya tenías cargado a mano.
 */
export async function importRows(
  supabase: SupabaseClient,
  userId: string,
  rows: ImportRow[],
  deps: { search?: SearchFn } = {},
): Promise<{ imported: number; notFound: string[] }> {
  const search = deps.search ?? searchItems;
  const batch = rows.slice(0, IMPORT_CHUNK).filter(validRow);

  const results = await mapLimit(batch, CONCURRENCY, async (row) => {
    const q = cleanTitleForSearch(row.title);
    const found = await search(row.type, row.author ? `${q} ${row.author}` : q);
    let match = pickBestMatch(found, { title: q, year: row.year, author: row.author });
    if (!match && row.author) {
      match = pickBestMatch(await search(row.type, q), { title: q, year: row.year, author: row.author });
    }
    if (!match) return { row, ok: false };
    try {
      const itemId = await upsertItem(supabase, match);
      const { error } = await supabase.from("user_items").upsert(
        { user_id: userId, item_id: itemId, rating: row.rating, status: row.status },
        { onConflict: "user_id,item_id", ignoreDuplicates: true },
      );
      return { row, ok: !error };
    } catch {
      return { row, ok: false };
    }
  });

  return {
    imported: results.filter((r) => r.ok).length,
    notFound: results.filter((r) => !r.ok).map((r) => r.row.title),
  };
}
