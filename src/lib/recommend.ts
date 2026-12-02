import Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import { searchItems } from "./search";
import { upsertItem } from "./items";
import { ITEM_TYPES, TYPE_LABEL, type ItemType, type PathStep, type SearchResult } from "./types";

// Cuidado de tokens (ver la sección de costos en la spec):
// - Se llama al LLM solo cuando el usuario pide, con un tope diario por persona.
// - Al modelo le llega un resumen del perfil (top y bottom), no todos los gustos.
// - Se piden ~12 recomendaciones por llamada y se sirven desde la base.
// - Las instrucciones fijas van con cache_control para aprovechar el prompt caching.

const MODEL = process.env.ANTHROPIC_MODEL ?? "claude-sonnet-5-5";
const DAILY_LIMIT = Number(process.env.DAILY_REC_LIMIT ?? 3);
const MIN_LIKES = 5;
const TOP_N = 30;
const BOTTOM_N = 10;
const EXCLUDE_N = 80;

const SYSTEM_PROMPT = `Sos el motor de recomendaciones de "Red de gustos", una app donde un grupo de amigos carga lo que le gusta (películas, series, anime, música y libros) y recibe recomendaciones CRUZADAS entre formatos.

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

Tipos válidos: pelicula, serie, anime, musica, libro.

Respondé SOLO con JSON válido, sin texto antes ni después, con esta forma:
{"recomendaciones":[{"tipo":"pelicula","titulo":"Blade Runner 2049","anio":2017,"autor":null,"porque":"...","camino":[{"desde":"Evangelion","rasgo":"angustia existencial y tecnología"}]}]}`;

type LlmRec = {
  tipo: ItemType;
  titulo: string;
  anio?: number | null;
  autor?: string | null;
  porque: string;
  camino?: PathStep[];
};

type ProfileRow = {
  rating: number | null;
  status: string;
  items: { title: string; subtitle: string | null; year: number | null; type: ItemType } | null;
};

const label = (i: { title: string; subtitle: string | null; year: number | null; type: ItemType }) =>
  `${i.title}${i.year ? ` (${i.year})` : ""}${i.subtitle ? ` — ${i.subtitle}` : ""} [${TYPE_LABEL[i.type]}]`;

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

export async function remainingToday(supabase: SupabaseClient, userId: string) {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { count } = await supabase
    .from("rec_requests")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .gte("created_at", since);
  return Math.max(0, DAILY_LIMIT - (count ?? 0));
}

/** Busca la obra recomendada en la API correspondiente. Si no existe, se descarta. */
async function verify(rec: LlmRec): Promise<SearchResult | null> {
  const query = rec.autor && (rec.tipo === "musica" || rec.tipo === "libro")
    ? `${rec.titulo} ${rec.autor}`
    : rec.titulo;
  let results = await searchItems(rec.tipo, query);
  if (results.length === 0 && query !== rec.titulo) results = await searchItems(rec.tipo, rec.titulo);
  if (rec.tipo === "musica") {
    results = results.filter((r) => r.external_id.startsWith("album:")).concat(
      results.filter((r) => !r.external_id.startsWith("album:")),
    );
  }

  const want = norm(rec.titulo);
  const titleMatches = (r: SearchResult) => {
    const names = [r.title, r.subtitle ?? ""].map(norm).filter(Boolean);
    return names.some((n) => n === want || n.includes(want) || (n.length > 3 && want.includes(n)));
  };
  const yearMatches = (r: SearchResult) =>
    !rec.anio || !r.year || Math.abs(r.year - rec.anio) <= 1;

  return (
    results.find((r) => titleMatches(r) && yearMatches(r)) ??
    results.find((r) => titleMatches(r)) ??
    (rec.anio ? results.find((r) => r.year === rec.anio) : undefined) ??
    null
  );
}

function parseRecs(text: string): LlmRec[] {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end === -1) return [];
  try {
    const data = JSON.parse(text.slice(start, end + 1)) as { recomendaciones?: LlmRec[] };
    return (data.recomendaciones ?? []).filter(
      (r) => r && ITEM_TYPES.includes(r.tipo) && typeof r.titulo === "string" && typeof r.porque === "string",
    );
  } catch {
    return [];
  }
}

export async function generateRecommendations(
  supabase: SupabaseClient,
  userId: string,
): Promise<{ error?: string; added?: number }> {
  if (!process.env.ANTHROPIC_API_KEY) return { error: "Falta ANTHROPIC_API_KEY en el .env.local." };

  if ((await remainingToday(supabase, userId)) <= 0) {
    return { error: `Llegaste al tope de ${DAILY_LIMIT} pedidos por día. Volvé mañana.` };
  }

  // 1. Perfil resumido
  const { data: rows } = await supabase
    .from("user_items")
    .select("rating, status, items(title, subtitle, year, type)")
    .eq("user_id", userId)
    .returns<ProfileRow[]>();
  const all = (rows ?? []).filter((r) => r.items);
  const likes = all.filter((r) => r.status === "gusta");
  if (likes.length < MIN_LIKES) {
    return { error: `Cargá al menos ${MIN_LIKES} gustos para pedir recomendaciones.` };
  }

  const byRating = [...likes].sort((a, b) => (b.rating ?? 3) - (a.rating ?? 3));
  const top = byRating.filter((r) => (r.rating ?? 3) >= 3).slice(0, TOP_N);
  const bottom = likes.filter((r) => r.rating !== null && r.rating <= 2).slice(0, BOTTOM_N);

  const { data: pastRecs } = await supabase
    .from("recommendations")
    .select("items(title)")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(EXCLUDE_N)
    .returns<{ items: { title: string } | null }[]>();

  const inProfile = new Set([...top, ...bottom].map((r) => r.items!.title));
  const exclude = [
    ...all.filter((r) => !inProfile.has(r.items!.title)).map((r) => r.items!.title),
    ...(pastRecs ?? []).map((r) => r.items?.title).filter((t): t is string => !!t),
  ].slice(0, EXCLUDE_N);

  const profile = [
    "Lo que más le gusta (puntaje de 1 a 5):",
    ...top.map((r) => `- ${label(r.items!)}: ${r.rating ?? "sin puntaje"}`),
    bottom.length ? "\nLo que NO le gustó:" : "",
    ...bottom.map((r) => `- ${label(r.items!)}: ${r.rating}`),
    exclude.length ? `\nYa conoce o descartó (no recomendar): ${exclude.join("; ")}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  // Se registra el pedido antes de llamar, así un error no permite reintentos infinitos.
  await supabase.from("rec_requests").insert({ user_id: userId });

  // 2. Llamada al LLM
  const anthropic = new Anthropic();
  let text = "";
  try {
    const msg = await anthropic.messages.create({
      model: MODEL,
      max_tokens: 3000,
      system: [{ type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: profile }],
    });
    text = msg.content.map((b) => (b.type === "text" ? b.text : "")).join("");
  } catch (e) {
    console.error("Error del LLM", e);
    return { error: "El modelo no respondió. Probá de nuevo en un rato." };
  }

  const recs = parseRecs(text);
  if (recs.length === 0) return { error: "No se pudieron leer las recomendaciones. Probá de nuevo." };

  // 3. Validar contra las APIs y guardar
  const { data: known } = await supabase.from("user_items").select("item_id").eq("user_id", userId);
  const { data: knownRecs } = await supabase.from("recommendations").select("item_id").eq("user_id", userId);
  const seen = new Set([...(known ?? []), ...(knownRecs ?? [])].map((r) => r.item_id as string));

  const verified = await Promise.all(recs.map(async (r) => ({ rec: r, match: await verify(r) })));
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
        path: (rec.camino ?? []).slice(0, 3),
      });
      if (!error) added++;
    } catch (e) {
      console.error("No se pudo guardar la recomendación", rec.titulo, e);
    }
  }

  if (added === 0) return { error: "Esta vez no salió nada nuevo. Probá de nuevo." };
  return { added };
}
