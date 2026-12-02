import type { ItemType, PathStep } from "./types";
import { norm } from "./text";

export type LlmRec = {
  tipo: ItemType;
  titulo: string;
  anio: number | null;
  autor: string | null;
  porque: string;
  camino: PathStep[];
  rasgos: string[];
};

// El modelo a veces escribe "película", "Música", "movie", "album"... Se normaliza todo.
const TYPE_ALIASES: Record<string, ItemType> = {
  pelicula: "pelicula", peli: "pelicula", film: "pelicula", movie: "pelicula",
  serie: "serie", series: "serie", tv: "serie", show: "serie",
  anime: "anime",
  musica: "musica", music: "musica", album: "musica", disco: "musica", cancion: "musica",
  libro: "libro", book: "libro", novela: "libro",
};

export function toType(raw: unknown): ItemType | null {
  if (typeof raw !== "string") return null;
  return TYPE_ALIASES[norm(raw)] ?? null;
}

/** Normaliza un rasgo/tag: minúsculas, sin espacios de más, corto. */
export function normalizeTag(raw: string): string | null {
  const t = raw
    .toLowerCase()
    .replace(/["«»“”]/g, "")
    .replace(/\s+/g, " ")
    .replace(/^[\s\-–•*.]+|[\s.]+$/g, "")
    .trim();
  return t.length >= 2 && t.length <= 40 ? t : null;
}

/**
 * Recorre el texto y devuelve cada objeto { ... } de primer nivel dentro del array de
 * recomendaciones, respetando strings y escapes. Si uno está roto o la respuesta se cortó,
 * los demás se salvan igual.
 */
export function extractObjects(text: string): Record<string, unknown>[] {
  const arrStart = text.indexOf("[", Math.max(0, text.indexOf("recomendaciones")));
  if (arrStart === -1) return [];
  const out: Record<string, unknown>[] = [];
  let depth = 0;
  let inString = false;
  let escaped = false;
  let objStart = -1;
  for (let i = arrStart + 1; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') inString = true;
    else if (c === "{") {
      if (depth === 0) objStart = i;
      depth++;
    } else if (c === "}") {
      depth--;
      if (depth === 0 && objStart !== -1) {
        try {
          out.push(JSON.parse(text.slice(objStart, i + 1)));
        } catch {
          // objeto roto: se saltea
        }
        objStart = -1;
      }
    } else if (c === "]" && depth === 0) break;
  }
  return out;
}

const str = (v: unknown) => (typeof v === "string" ? v : null);

function toRec(r: Record<string, unknown>): LlmRec | null {
  const tipo = toType(r?.tipo ?? r?.type);
  const titulo = str(r?.titulo ?? r?.title);
  if (!tipo || !titulo) return null;
  const year = r.anio ?? r.year;
  const camino = Array.isArray(r.camino)
    ? (r.camino as Record<string, unknown>[])
        .map((s) => ({ desde: str(s?.desde) ?? "", rasgo: str(s?.rasgo) ?? "" }))
        .filter((s) => s.desde && s.rasgo)
        .slice(0, 3)
    : [];
  const rasgos = Array.isArray(r.rasgos)
    ? (r.rasgos as unknown[]).map((t) => (typeof t === "string" ? normalizeTag(t) : null)).filter((t): t is string => !!t)
    : [];
  return {
    tipo,
    titulo,
    anio: typeof year === "number" ? year : null,
    autor: str(r.autor ?? r.author),
    porque: String(r.porque ?? r["porqué"] ?? r.reason ?? ""),
    camino,
    rasgos: rasgos.slice(0, 5),
  };
}

/** Lee la respuesta del modelo. Si el JSON entero es válido lo usa; si no, rescata objeto por objeto. */
export function parseRecs(text: string): { recs: LlmRec[]; rescued: boolean } {
  const clean = text.replace(/```(?:json)?/gi, "");
  let list: Record<string, unknown>[] = [];
  let rescued = false;
  try {
    const data = JSON.parse(clean.slice(clean.indexOf("{"), clean.lastIndexOf("}") + 1)) as Record<string, unknown>;
    const raw = data.recomendaciones ?? data.recommendations;
    if (Array.isArray(raw)) list = raw as Record<string, unknown>[];
  } catch {
    list = extractObjects(clean);
    rescued = true;
  }
  return {
    recs: list.map(toRec).filter((r): r is LlmRec => r !== null),
    rescued,
  };
}
