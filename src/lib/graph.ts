import type { ItemType, PathStep } from "./types";
import { sameTitle } from "./text";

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

export function buildGraph(input: GraphInput, opts: { maxTags?: number } = {}): Graph {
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

  // 2. Likes, colgados de sus clusters (o de "sin agrupar").
  const likeNodes: GraphNode[] = [];
  for (const l of likes) {
    let clusters = (l.item.tags ?? []).filter((t) => chosenSet.has(t));
    if (clusters.length === 0) clusters = [OTHER_TAG];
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
  for (const t of [...chosen, OTHER_TAG]) {
    const n = clusterSize.get(t) ?? 0;
    if (n === 0) continue;
    nodes.push({ id: tagId(t), kind: "tag", label: t, weight: n, clusters: [t] });
  }
  nodes.push(...likeNodes, ...recNodes);

  // Aristas hacia clusters inexistentes (p. ej. "sin agrupar" vacío) se descartan.
  const ids = new Set(nodes.map((n) => n.id));
  return { nodes, edges: edges.filter((e) => ids.has(e.source) && ids.has(e.target)) };
}
