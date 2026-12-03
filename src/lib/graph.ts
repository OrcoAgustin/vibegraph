import type { ItemType, PathStep } from "./types";
import { norm, sameTitle } from "./text";

// Construye la red a partir de tus gustos y recomendaciones. Función pura: no toca la base.
//
// Tres tipos de nodo:
//   tag  → un rasgo compartido ("ciencia ficción melancólica"), es el cluster
//   like → algo que te gusta (puntaje 3+ o sin puntaje)
//   rec  → una recomendación pendiente de respuesta o guardada en pendientes
// Aristas:
//   like → tag   (la obra tiene ese rasgo)
//   like → rec   (paso del camino que explicó la recomendación, con el rasgo como etiqueta)
//   tag  → rec   (solo si el camino no se pudo resolver: se cuelga de sus rasgos)

/** Ya no se usa para agrupar (ver groupLeftovers); queda por compatibilidad. */
export const OTHER_TAG = "sin agrupar";

export type GraphItem = {
  id: string;
  title: string;
  type: ItemType;
  image_url: string | null;
  subtitle?: string | null;
  year?: number | null;
  tags: string[] | null;
};

export type GraphInput = {
  likes: { item: GraphItem; rating: number | null }[];
  recs: { id: string; item: GraphItem; reason: string; path: PathStep[] | null }[];
};

export type GraphNode = {
  id: string;
  kind: "tag" | "like" | "rec";
  label: string;
  itemType?: ItemType;
  image?: string | null;
  detail?: string;
  /** Para tags: cuántas obras tuyas lo tienen. Para likes: el puntaje. */
  weight: number;
  /** Tags (clusters) a los que pertenece el nodo. */
  clusters: string[];
};

export type GraphEdge = {
  id: string;
  source: string;
  target: string;
  kind: "like-tag" | "path" | "tag-rec";
  label?: string;
};

export type Graph = { nodes: GraphNode[]; edges: GraphEdge[] };

const tagId = (t: string) => `tag:${t}`;
const likeId = (id: string) => `like:${id}`;
const recId = (id: string) => `rec:${id}`;

// --- Agrupar lo que no entra en ningún rasgo ---------------------------------------------
// El LLM taggea por lotes y a veces inventa rasgos muy específicos ("ciencia ficción dura",
// "ciencia ficción melancólica"), que por separado no llegan a formar cluster. Acá se buscan
// palabras o pares de palabras compartidas entre esos rasgos para juntarlos igual.

const LOOSE: Record<ItemType, string> = {
  pelicula: "películas sueltas",
  serie: "series sueltas",
  anime: "anime suelto",
  musica: "música suelta",
  libro: "libros sueltos",
};
const LOOSE_LABELS = new Set(Object.values(LOOSE));

/** Cluster de respaldo para obras sin rasgos que compartir: uno por tipo. */
export const looseTag = (type: ItemType) => LOOSE[type];

const STOP = new Set(
  "de del la las el los lo y e o u con sin en a al por para un una unos unas su sus que entre sobre muy mas tipo estilo tono".split(" "),
);

/** Raíz rústica para comparar: sin tildes, sin plural y sin género ("melancólicas" ≈ "melancólico"). */
export function stem(word: string): string | null {
  let w = norm(word);
  if (w.length < 4 || STOP.has(w) || /\d/.test(w)) return null;
  if (/[aeo]s$/.test(w) && w.length > 4) w = w.slice(0, -1);
  if (/[ao]$/.test(w) && w.length > 5) w = w.slice(0, -1);
  return w;
}

/**
 * Agrupa obras sueltas por palabras (o pares de palabras) que se repiten en sus rasgos.
 * Devuelve índice de obra → labels de cluster. Las que no comparten nada van a "<tipo> sueltos".
 */
export function groupLeftovers(
  items: { i: number; tags: string[]; type: ItemType }[],
  existing: string[],
  maxGroups = 8,
): Map<number, string[]> {
  type Cand = { key: string; bigram: boolean; members: Set<number>; surface: Map<string, number> };
  const cands = new Map<string, Cand>();
  const add = (key: string, bigram: boolean, i: number, surface: string) => {
    const c = cands.get(key) ?? { key, bigram, members: new Set(), surface: new Map() };
    c.members.add(i);
    c.surface.set(surface, (c.surface.get(surface) ?? 0) + 1);
    cands.set(key, c);
  };
  for (const it of items) {
    for (const tag of it.tags) {
      const words = tag.split(/\s+/).map((w) => ({ w, s: stem(w) }));
      words.forEach(({ w, s }, k) => {
        if (!s) return;
        add(s, false, it.i, w);
        const next = words[k + 1];
        if (next?.s) add(`${s} ${next.s}`, true, it.i, `${w} ${next.w}`);
      });
    }
  }

  const out = new Map<number, string[]>();
  const covered = new Set<number>();
  const byNorm = new Map(existing.map((t) => [norm(t), t]));

  // Primero: si un rasgo suelto contiene uno de los clusters que ya existen ("jazz cool" → "jazz"),
  // la obra se suma a ese cluster aunque sea la única.
  const keyOf = (tag: string) => tag.split(/\s+/).map(stem).filter(Boolean).join(" ");
  const existingByKey = new Map<string, string>(existing.map((t) => [keyOf(t), t] as [string, string]).filter(([k]) => k));
  for (const c of cands.values()) {
    const label = existingByKey.get(c.key);
    if (!label) continue;
    for (const i of c.members) {
      const prev = out.get(i) ?? [];
      if (!prev.includes(label)) out.set(i, [...prev, label]);
      covered.add(i);
    }
  }
  for (let g = 0; g < maxGroups; g++) {
    let best: Cand | null = null;
    let bestScore = 0;
    for (const c of cands.values()) {
      const fresh = [...c.members].filter((i) => !covered.has(i)).length;
      // Un par de palabras gana si junta casi lo mismo: es un nombre más claro.
      const score = fresh + (c.bigram ? 0.5 : 0);
      if (fresh >= 2 && score > bestScore) {
        best = c;
        bestScore = score;
      }
    }
    if (!best) break;
    const surface = [...best.surface.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
    const label = byNorm.get(norm(surface)) ?? surface;
    for (const i of best.members) {
      if (covered.has(i)) continue;
      covered.add(i);
      out.set(i, [label]);
    }
    cands.delete(best.key);
  }
  for (const it of items) if (!covered.has(it.i)) out.set(it.i, [looseTag(it.type)]);
  return out;
}

export function buildGraph(input: GraphInput, opts: { maxTags?: number; maxExtraTags?: number } = {}): Graph {
  const maxTags = opts.maxTags ?? 12;
  const likes = input.likes.filter((l) => (l.rating ?? 3) >= 3);

  // 1. Elegir los rasgos más frecuentes como clusters.
  const count = new Map<string, number>();
  for (const l of likes) for (const t of l.item.tags ?? []) count.set(t, (count.get(t) ?? 0) + 1);
  const minCount = likes.length >= 15 ? 2 : 1;
  const chosen = [...count.entries()]
    .filter(([, n]) => n >= minCount)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, maxTags)
    .map(([t]) => t);
  const chosenSet = new Set(chosen);

  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const clusterSize = new Map<string, number>();

  // 2. Likes, colgados de sus clusters. Los que no entran en ninguno se agrupan por palabras
  //    compartidas entre sus rasgos y, si ni así, por tipo de obra (ver groupLeftovers).
  const direct = likes.map((l) => (l.item.tags ?? []).filter((t) => chosenSet.has(t)));
  const leftovers = likes.map((l, i) => ({ i, tags: l.item.tags ?? [], type: l.item.type })).filter((x) => direct[x.i].length === 0);
  const extra = groupLeftovers(leftovers, chosen, opts.maxExtraTags ?? 8);
  const extraOrder: string[] = [];
  for (const labels of extra.values()) for (const t of labels) if (!chosenSet.has(t) && !extraOrder.includes(t)) extraOrder.push(t);
  // Primero los agrupados por palabra, al final los "sueltos" por tipo.
  extraOrder.sort((a, b) => Number(LOOSE_LABELS.has(a)) - Number(LOOSE_LABELS.has(b)));

  const likeNodes: GraphNode[] = [];
  for (const [i, l] of likes.entries()) {
    const clusters = direct[i].length > 0 ? direct[i] : (extra.get(i) ?? [looseTag(l.item.type)]);
    const node: GraphNode = {
      id: likeId(l.item.id),
      kind: "like",
      label: l.item.title,
      itemType: l.item.type,
      image: l.item.image_url,
      detail: [l.item.subtitle, l.item.year].filter(Boolean).join(" · "),
      weight: l.rating ?? 3,
      clusters,
    };
    likeNodes.push(node);
    for (const c of clusters) {
      clusterSize.set(c, (clusterSize.get(c) ?? 0) + 1);
      edges.push({ id: `e:${node.id}->${tagId(c)}`, source: node.id, target: tagId(c), kind: "like-tag" });
    }
  }

  // 3. Recomendaciones, conectadas por su camino.
  const likeIds = new Set(likes.map((l) => l.item.id));
  const recNodes: GraphNode[] = [];
  for (const r of input.recs) {
    if (likeIds.has(r.item.id)) continue; // ya es un gusto
    const id = recId(r.item.id);
    if (recNodes.some((n) => n.id === id)) continue;

    const pathEdges: GraphEdge[] = [];
    const clusters = new Set<string>();
    for (const step of r.path ?? []) {
      const from = likeNodes.find((n) => sameTitle(n.label, step.desde));
      if (!from) continue;
      const eid = `e:${from.id}->${id}`;
      if (pathEdges.some((e) => e.id === eid)) continue;
      pathEdges.push({ id: eid, source: from.id, target: id, kind: "path", label: step.rasgo });
      from.clusters.forEach((c) => clusters.add(c));
    }
    if (pathEdges.length === 0) {
      for (const t of r.item.tags ?? []) {
        if (!chosenSet.has(t)) continue;
        pathEdges.push({ id: `e:${tagId(t)}->${id}`, source: tagId(t), target: id, kind: "tag-rec" });
        clusters.add(t);
      }
    }
    if (pathEdges.length === 0) continue; // sin conexión visible: no aporta a la red

    recNodes.push({
      id,
      kind: "rec",
      label: r.item.title,
      itemType: r.item.type,
      image: r.item.image_url,
      detail: r.reason,
      weight: pathEdges.length,
      clusters: [...clusters],
    });
    edges.push(...pathEdges);
  }

  // 4. Nodos de cluster (solo los que tienen algo adentro).
  for (const t of [...chosen, ...extraOrder]) {
    const n = clusterSize.get(t) ?? 0;
    if (n === 0) continue;
    nodes.push({ id: tagId(t), kind: "tag", label: t, weight: n, clusters: [t] });
  }
  nodes.push(...likeNodes, ...recNodes);

  // Aristas hacia clusters inexistentes (p. ej. "sin agrupar" vacío) se descartan.
  const ids = new Set(nodes.map((n) => n.id));
  return { nodes, edges: edges.filter((e) => ids.has(e.source) && ids.has(e.target)) };
}
