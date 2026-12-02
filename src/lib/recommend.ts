import Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import { searchItems } from "./search";
import { upsertItem } from "./items";
import { pickBestMatch } from "./match";
import { parseRecs, type LlmRec } from "./recs-parse";
import { TYPE_LABEL, type ItemType, type SearchResult } from "./types";

// Cuidado de tokens (ver la sección de costos en la spec):
// - Se llama al LLM solo cuando el usuario pide, con un tope diario por persona.
// - Al modelo le llega un resumen del perfil (top y bottom), no todos los gustos.
// - Se piden ~12 recomendaciones por llamada y se sirven desde la base.
// - Las instrucciones fijas van con cache_control para aprovechar el prompt caching.

const MODEL = process.env.ANTHROPIC_MODEL ?? "claude-sonnet-5-5";
export const DAILY_LIMIT = () => Number(process.env.DAILY_REC_LIMIT ?? 3);
export const MIN_LIKES = 5;
const TOP_N = 30;
const BOTTOM_N = 10;
const EXCLUDE_N = 80;

export const SYSTEM_PROMPT = `Sos el motor de recomendaciones de "Red de gustos", una app donde un grupo de amigos carga lo que le gusta (películas, series, anime, música y libros) y recibe recomendaciones CRUZADAS entre formatos.

Tu trabajo: a partir del perfil de una persona, recomendar obras que probablemente le encanten, explicando el camino desde sus gustos.

Reglas:
- Recomendá 12 obras. Mezclá formatos: al menos 3 tipos distintos, y priorizá saltos entre formatos (de un disco a una película, de un anime a un libro).
- Nunca recomiendes algo que esté en "Ya conoce o descartó" ni en sus gustos.
- Usá lo que puntuó bajo para evitar cosas parecidas.
- Evitá lo obvio y lo ultra masivo salvo que encaje muy bien. Preferí joyas que conecten con rasgos concretos de sus gustos.
- Solo obras reales y verificables. Usá el título original (o el más conocido internacionalmente) y el año exacto.
- Para música, recomendá álbumes (no canciones sueltas) y poné el artista en "autor". Para libros, poné el autor en "autor".
- "porque": una sola línea en español rioplatense, concreta, sin adjetivos vacíos.
- "camino": de 1 a 3 pasos. Cada paso dice desde qué gusto suyo (título exacto de su lista) y por qué rasgo se llega.
- "rasgos": de 2 a 4 rasgos de la obra recomendada (vibra, tema o estilo; 1 a 3 palabras cada uno, en minúscula). Si encaja, reutilizá los rasgos frecuentes del perfil.

Tipos válidos: pelicula, serie, anime, musica, libro (en minúscula y sin tilde).

Formato de salida: SOLO JSON válido, sin texto antes ni después y sin bloques de código, con esta forma exacta:
{"recomendaciones":[{"tipo":"pelicula","titulo":"Blade Runner 2049","anio":2017,"autor":null,"porque":"...","camino":[{"desde":"Evangelion","rasgo":"angustia existencial y tecnología"}],"rasgos":["ciencia ficción melancólica","soledad"]}]}

Antes de terminar, revisá con cuidado que el JSON sea válido:
- Dentro de los textos NUNCA uses comillas dobles. Si necesitás citar algo, usá « » o comillas simples.
- Sin saltos de línea dentro de los textos.
- Sin comas antes de un } o un ].
- Cerrá todas las llaves y corchetes.
- Sé breve en "porque" y "rasgo" para no cortarte a mitad de respuesta.`;

export type LlmResponse = { text: string; stopReason: string | null; inputTokens: number; outputTokens: number };
export type LlmCall = (system: string, user: string) => Promise<LlmResponse>;
export type SearchFn = (type: ItemType, q: string) => Promise<SearchResult[]>;

/** Crea la llamada real a Claude. En los tests se reemplaza por una función falsa. */
export function makeClaudeCall(model: string, maxTokens: number): LlmCall {
  return async (system, user) => {
    const anthropic = new Anthropic();
    const msg = await anthropic.messages.create({
      model,
      max_tokens: maxTokens,
      system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: user }],
    });
    return {
      text: msg.content.map((b) => (b.type === "text" ? b.text : "")).join(""),
      stopReason: msg.stop_reason,
      inputTokens: msg.usage.input_tokens,
      outputTokens: msg.usage.output_tokens,
    };
  };
}

type ProfileItem = { title: string; subtitle: string | null; year: number | null; type: ItemType; tags: string[] | null };
type ProfileRow = { rating: number | null; status: string; items: ProfileItem | null };

const label = (i: ProfileItem) =>
  `${i.title}${i.year ? ` (${i.year})` : ""}${i.subtitle ? ` — ${i.subtitle}` : ""} [${TYPE_LABEL[i.type]}]`;

export async function remainingToday(supabase: SupabaseClient, userId: string) {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { count } = await supabase
    .from("rec_requests")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .gte("created_at", since);
  return Math.max(0, DAILY_LIMIT() - (count ?? 0));
}

/** Arma el texto del perfil que recibe el modelo: top, bottom, rasgos frecuentes y exclusiones. */
export function buildProfileText(rows: ProfileRow[], pastRecTitles: string[]): string {
  const all = rows.filter((r) => r.items);
  const likes = all.filter((r) => r.status === "gusta");
  const byRating = [...likes].sort((a, b) => (b.rating ?? 3) - (a.rating ?? 3));
  const top = byRating.filter((r) => (r.rating ?? 3) >= 3).slice(0, TOP_N);
  const bottom = likes.filter((r) => r.rating !== null && r.rating <= 2).slice(0, BOTTOM_N);

  const tagCount = new Map<string, number>();
  for (const r of top) for (const t of r.items!.tags ?? []) tagCount.set(t, (tagCount.get(t) ?? 0) + 1);
  const topTags = [...tagCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([t]) => t);

  const inProfile = new Set([...top, ...bottom].map((r) => r.items!.title));
  const exclude = [
    ...all.filter((r) => !inProfile.has(r.items!.title)).map((r) => r.items!.title),
    ...pastRecTitles,
  ].slice(0, EXCLUDE_N);

  return [
    "Lo que más le gusta (puntaje de 1 a 5):",
    ...top.map((r) => `- ${label(r.items!)}: ${r.rating ?? "sin puntaje"}`),
    bottom.length ? "\nLo que NO le gustó:" : "",
    ...bottom.map((r) => `- ${label(r.items!)}: ${r.rating}`),
    topTags.length ? `\nRasgos frecuentes en sus gustos: ${topTags.join(", ")}` : "",
    exclude.length ? `\nYa conoce o descartó (no recomendar): ${exclude.join("; ")}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** Busca la obra recomendada en la API correspondiente. Si no existe, se descarta. */
async function verify(rec: LlmRec, search: SearchFn): Promise<SearchResult | null> {
  const withAuthor = rec.autor && (rec.tipo === "musica" || rec.tipo === "libro");
  const query = withAuthor ? `${rec.titulo} ${rec.autor}` : rec.titulo;
  let results = await search(rec.tipo, query);
  let match = pickBestMatch(results, { title: rec.titulo, year: rec.anio, author: rec.autor });
  if (!match && withAuthor) {
    results = await search(rec.tipo, rec.titulo);
    match = pickBestMatch(results, { title: rec.titulo, year: rec.anio, author: rec.autor });
  }
  return match;
}

export async function generateRecommendations(
  supabase: SupabaseClient,
  userId: string,
  deps: { llm?: LlmCall; search?: SearchFn } = {},
): Promise<{ error?: string; added?: number }> {
  const llm = deps.llm ?? makeClaudeCall(MODEL, 4000);
  const search = deps.search ?? searchItems;
  if (!deps.llm && !process.env.ANTHROPIC_API_KEY) return { error: "Falta ANTHROPIC_API_KEY en el .env.local." };

  if ((await remainingToday(supabase, userId)) <= 0) {
    return { error: `Llegaste al tope de ${DAILY_LIMIT()} pedidos por día. Volvé mañana.` };
  }

  // 1. Perfil resumido
  const { data: rows } = await supabase
    .from("user_items")
    .select("rating, status, items(title, subtitle, year, type, tags)")
    .eq("user_id", userId)
    .returns<ProfileRow[]>();
  const likesCount = (rows ?? []).filter((r) => r.items && r.status === "gusta").length;
  if (likesCount < MIN_LIKES) {
    return { error: `Cargá al menos ${MIN_LIKES} gustos para pedir recomendaciones.` };
  }

  const { data: pastRecs } = await supabase
    .from("recommendations")
    .select("items(title)")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(EXCLUDE_N)
    .returns<{ items: { title: string } | null }[]>();
  const profile = buildProfileText(
    rows ?? [],
    (pastRecs ?? []).map((r) => r.items?.title).filter((t): t is string => !!t),
  );

  // Se registra el pedido antes de llamar, así un error no permite reintentos infinitos.
  await supabase.from("rec_requests").insert({ user_id: userId });

  // 2. Llamada al LLM
  let res: LlmResponse;
  try {
    res = await llm(SYSTEM_PROMPT, profile);
    console.log(`[recs] stop_reason=${res.stopReason} tokens in=${res.inputTokens} out=${res.outputTokens}`);
    if (res.stopReason === "max_tokens") console.error("[recs] La respuesta se cortó por max_tokens");
  } catch (e) {
    console.error("Error del LLM", e);
    return { error: "El modelo no respondió. Probá de nuevo en un rato." };
  }

  const { recs, rescued } = parseRecs(res.text);
  if (rescued) console.log(`[recs] El JSON completo no era válido; se rescataron ${recs.length}`);
  if (recs.length === 0) {
    console.error("[recs] Respuesta sin recomendaciones válidas:\n", res.text.slice(0, 4000));
    return { error: "No se pudieron leer las recomendaciones. Probá de nuevo." };
  }

  // 3. Validar contra las APIs y guardar
  const { data: known } = await supabase.from("user_items").select("item_id").eq("user_id", userId);
  const { data: knownRecs } = await supabase.from("recommendations").select("item_id").eq("user_id", userId);
  const seen = new Set([...(known ?? []), ...(knownRecs ?? [])].map((r) => r.item_id as string));

  const verified = await Promise.all(recs.map(async (r) => ({ rec: r, match: await verify(r, search) })));
  let added = 0;
  for (const { rec, match } of verified) {
    if (!match) continue;
    try {
      const itemId = await upsertItem(supabase, match);
      if (seen.has(itemId)) continue;
      seen.add(itemId);
      const { error } = await supabase.from("recommendations").insert({
        user_id: userId,
        item_id: itemId,
        reason: rec.porque.slice(0, 500),
        path: rec.camino,
      });
      if (error) continue;
      added++;
      // Los rasgos de la recomendación sirven de tags gratis para la red (solo si la obra no tenía).
      if (rec.rasgos.length) {
        await supabase.from("items").update({ tags: rec.rasgos }).eq("id", itemId).is("tags", null);
      }
    } catch (e) {
      console.error("No se pudo guardar la recomendación", rec.titulo, e);
    }
  }

  const unverified = verified.filter((v) => !v.match).map((v) => `${v.rec.titulo} [${v.rec.tipo}]`);
  if (unverified.length) console.log("[recs] Descartadas por no encontrarse:", unverified.join(", "));
  console.log(`[recs] Guardadas ${added}`);

  if (added === 0) return { error: "Esta vez no salió nada nuevo. Probá de nuevo." };
  return { added };
}
