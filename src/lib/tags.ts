import type { SupabaseClient } from "@supabase/supabase-js";
import { makeClaudeCall, type LlmCall } from "./recommend";
import { normalizeTag } from "./recs-parse";
import { TYPE_LABEL, type ItemType } from "./types";

// Tags (rasgos) por obra para agrupar la red. Se generan UNA vez por obra y quedan para todos.
// Usa el modelo chico y un formato de líneas simple ("3: tag, tag, tag") que no se rompe como el JSON.

const TAG_MODEL = process.env.ANTHROPIC_TAG_MODEL ?? "claude-haiku-5-5";
export const TAG_BATCH = 40;

export const TAG_SYSTEM = `Asignás rasgos a obras (películas, series, anime, música, libros) para agruparlas en una red de gustos.

Para cada obra devolvé 3 rasgos: vibra, tema o estilo (por ejemplo: «ciencia ficción melancólica», «coming of age», «humor absurdo», «distopía», «synth ochentoso», «fantasía épica»).
- En español, minúscula, de 1 a 3 palabras.
- Que sirvan para conectar obras de formatos distintos: evitá rasgos que solo describen el formato («película», «álbum», «novela»).
- Reutilizá los rasgos de la lista "Rasgos existentes" cuando encajen, así las obras se agrupan.

Respondé SOLO con una línea por obra, con su número, así:
1: rasgo, rasgo, rasgo
2: rasgo, rasgo, rasgo`;

type TagItem = { id: string; title: string; subtitle: string | null; year: number | null; type: ItemType };

export function buildTagPrompt(items: TagItem[], existingTags: string[]): string {
  return [
    existingTags.length ? `Rasgos existentes: ${existingTags.join(", ")}\n` : "",
    "Obras:",
    ...items.map(
      (it, i) =>
        `${i + 1}. ${it.title}${it.year ? ` (${it.year})` : ""}${it.subtitle ? ` — ${it.subtitle}` : ""} [${TYPE_LABEL[it.type]}]`,
    ),
  ]
    .filter(Boolean)
    .join("\n");
}

/** "1: a, b, c" → Map(1 → [a, b, c]). Ignora líneas que no siguen el formato. */
export function parseTagLines(text: string): Map<number, string[]> {
  const out = new Map<number, string[]>();
  for (const raw of text.split(/\r?\n/)) {
    // Tolera markdown que a veces agrega el modelo: "**1.**", "- 1:", "### 1)", `1: ...`.
    const line = raw.replace(/\*\*|__|`/g, "").replace(/^\s*(?:[-*•>#]+\s*)+/, "");
    const m = line.match(/^\s*(\d+)\s*[:.)\-–]\s*(.+)$/);
    if (!m) continue;
    const tags = m[2]
      .split(/[,;]/)
      .map(normalizeTag)
      .filter((t): t is string => !!t);
    const unique = [...new Set(tags)].slice(0, 4);
    if (unique.length) out.set(Number(m[1]), unique);
  }
  return out;
}

/** Los rasgos más usados en toda la base, para que el modelo los reutilice. */
async function popularTags(supabase: SupabaseClient, limit = 60): Promise<string[]> {
  const { data } = await supabase.from("items").select("tags").not("tags", "is", null).limit(2000);
  const count = new Map<string, number>();
  for (const row of data ?? []) for (const t of (row.tags as string[]) ?? []) count.set(t, (count.get(t) ?? 0) + 1);
  return [...count.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([t]) => t);
}

/**
 * Taggea un lote de obras del usuario que todavía no tienen rasgos.
 * Devuelve cuántas taggeó y cuántas quedan.
 */
export async function tagUntaggedItems(
  supabase: SupabaseClient,
  userId: string,
  deps: { llm?: LlmCall } = {},
): Promise<{ tagged: number; remaining: number; error?: string }> {
  const { data } = await supabase
    .from("user_items")
    .select("items!inner(id, title, subtitle, year, type, tags)")
    .eq("user_id", userId)
    .is("items.tags", null)
    .returns<{ items: TagItem }[]>();
  const pending = (data ?? []).map((r) => r.items).filter(Boolean);
  if (pending.length === 0) return { tagged: 0, remaining: 0 };
  if (!deps.llm && !process.env.ANTHROPIC_API_KEY) {
    return { tagged: 0, remaining: pending.length, error: "Falta ANTHROPIC_API_KEY" };
  }

  const batch = pending.slice(0, TAG_BATCH);
  const llm = deps.llm ?? makeClaudeCall(TAG_MODEL, 4000);
  const prompt = buildTagPrompt(batch, await popularTags(supabase));

  let text: string;
  let stopReason: string | null;
  try {
    const res = await llm(TAG_SYSTEM, prompt);
    text = res.text;
    stopReason = res.stopReason;
    console.log(`[tags] ${batch.length} obras, tokens in=${res.inputTokens} out=${res.outputTokens}`);
  } catch (e) {
    console.error("[tags] Error del LLM", e);
    return { tagged: 0, remaining: pending.length, error: "El modelo no respondió" };
  }

  const parsed = parseTagLines(text);
  if (parsed.size === 0) {
    // Respuesta ilegible: no se guarda nada, así esas obras no quedan marcadas como "sin rasgos" para siempre.
        console.error("[tags] No se pudo leer la respuesta del modelo:", { stopReason, text: text.slice(0, 300) });
    return { tagged: 0, remaining: pending.length, error: "El modelo respondió en un formato que no se pudo leer" };
  }

  let tagged = 0;
  let saved = 0;
  await Promise.all(
    batch.map(async (item, i) => {
      // Si el modelo salteó una obra, se le pone [] para no reintentarla para siempre.
      const tags = parsed.get(i + 1) ?? [];
      // .select() devuelve las filas que cambiaron de verdad: si los permisos (RLS) bloquean el
      // update, Supabase no tira error, solo no cambia nada.
      const { data, error } = await supabase.from("items").update({ tags }).eq("id", item.id).is("tags", null).select("id");
      if (error || !data?.length) return;
      saved++;
      if (tags.length) tagged++;
    }),
  );
  if (saved === 0) {
    return {
      tagged: 0,
      remaining: pending.length,
      error: "No se pudieron guardar los rasgos en la base (¿corriste supabase/etapa2.sql en Supabase?)",
    };
  }
  return { tagged, remaining: Math.max(0, pending.length - saved) };
}

/**
 * Vuelve a dejar "sin analizar" (tags = null) las obras que te gustan y quedaron con [],
 * para que se taggeen de nuevo. Devuelve cuántas reseteó.
 */
export async function resetEmptyTags(supabase: SupabaseClient, userId: string): Promise<number> {
  const { data } = await supabase
    .from("user_items")
    .select("items!inner(id, tags)")
    .eq("user_id", userId)
    .returns<{ items: { id: string; tags: string[] | null } | null }[]>();
  const empty = (data ?? []).map((r) => r.items).filter((it) => it && Array.isArray(it.tags) && it.tags.length === 0);
  let reset = 0;
  await Promise.all(
    empty.map(async (it) => {
      const { data: rows, error } = await supabase.from("items").update({ tags: null }).eq("id", it!.id).select("id");
      if (!error && rows?.length) reset++;
    }),
  );
  return reset;
}
