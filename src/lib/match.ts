import type { SearchResult } from "./types";
import { norm, sameTitle } from "./text";

export type MatchQuery = { title: string; year?: number | null; author?: string | null };

/**
 * Elige el resultado de búsqueda que corresponde a una obra (de una recomendación o de un import).
 * Prioriza: título + año (±1) + autor, después título + año, después solo título.
 * Si no hay coincidencia de título, devuelve null (mejor descartar que cargar algo equivocado).
 */
export function pickBestMatch(results: SearchResult[], q: MatchQuery): SearchResult | null {
  const titleOk = (r: SearchResult) =>
    sameTitle(r.title, q.title) || (r.subtitle ? sameTitle(r.subtitle, q.title) : false);
  const yearOk = (r: SearchResult) => !q.year || !r.year || Math.abs(r.year - q.year) <= 1;
  const authorOk = (r: SearchResult) => {
    if (!q.author || !r.subtitle) return false;
    const a = norm(q.author).split(" ").filter((w) => w.length > 2);
    const s = norm(r.subtitle);
    return a.some((w) => s.includes(w));
  };

  // Para música, preferimos álbumes antes que canciones sueltas.
  const ordered = [...results].sort(
    (a, b) => Number(b.external_id.startsWith("album:")) - Number(a.external_id.startsWith("album:")),
  );
  const candidates = ordered.filter(titleOk);
  return (
    candidates.find((r) => yearOk(r) && authorOk(r)) ??
    candidates.find((r) => yearOk(r) && (!q.author || !r.subtitle || authorOk(r))) ??
    candidates.find(yearOk) ??
    null
  );
}

/** Saca "(Serie, #1)" y subtítulos tras ":" para buscar mejor. "Dune (Dune, #1)" → "Dune". */
export function cleanTitleForSearch(title: string): string {
  return title.replace(/\s*\([^)]*#\s*\d+[^)]*\)\s*$/, "").trim();
}
