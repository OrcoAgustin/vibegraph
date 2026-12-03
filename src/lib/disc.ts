import type { Graph, GraphNode } from "./graph";
import { circularMean, norm360, spreadAngles } from "./wheel";
import { ITEM_TYPES, type ItemType } from "./types";

// La red como un disco que se abre hacia afuera, por niveles:
//   centro          → vos
//   anillo 1 (type) → tipos de obra (Películas, Series, …), siempre visibles
//   anillo 2 (tag)  → los rasgos de los tipos que abriste (cada tipo tiene los suyos)
//   anillo 3 (like) → las obras de los rasgos que abriste
//   anillo 4 (rec)  → las recomendaciones que salen de lo visible (lo nuevo queda en el borde)
// Esto calcula a qué ángulo "quiere ir" cada nodo; la física (d3-force) lo hace flotar alrededor,
// siempre dentro de su anillo. Ángulos en grados, 0 = arriba, sentido horario. Función pura.

export type DiscKind = "type" | "tag" | "like" | "more" | "rec";

export type DiscNode = {
  id: string;
  kind: DiscKind;
  angle: number;
  /** Para tipos y rasgos es un nodo armado acá (label, weight = cantidad de obras, itemType). */
  node: GraphNode;
  /** Solo para "more": el id del rasgo al que pertenece y cuántas obras esconde. */
  tag?: string;
  hidden?: number;
  /** Tipos y rasgos: grados de vuelta que ocupa su sector y cuántos hijos muestra abierto. */
  span?: number;
  slots?: number;
};

export type DiscLink = {
  id: string;
  source: string;
  target: string;
  kind: "tag-type" | "like-tag" | "path" | "tag-rec";
  label?: string;
};

export type DiscLayout = { nodes: DiscNode[]; links: DiscLink[] };

export type DiscOptions = {
  /** Tipos abiertos. */
  openTypes?: Set<ItemType>;
  /** Rasgos abiertos (por id de nodo: "tag:<tipo>:<rasgo>"). */
  open?: Set<string>;
  /** Rasgos donde se pidió ver todas las obras (por id de nodo). */
  showAll?: Set<string>;
  maxPerTag?: number;
  /** Separación mínima entre recomendaciones, en grados. */
  minRecDeg?: number;
};

export const TYPE_PLURAL: Record<ItemType, string> = {
  pelicula: "Películas",
  serie: "Series",
  anime: "Anime",
  musica: "Música",
  libro: "Libros",
};

/** Fracción del sector que ocupan los hijos (el resto es aire entre sectores). */
export const SECTOR_FILL = 0.8;

export const typeId = (t: ItemType) => `type:${t}`;
export const tagNodeId = (t: ItemType, label: string) => `tag:${t}:${label}`;

/** Saca de la red los nodos de tipos filtrados (y sus aristas). */
export function filterGraph(graph: Graph, types: Set<ItemType>): Graph {
  const nodes = graph.nodes.filter((n) => n.kind === "tag" || (n.itemType && types.has(n.itemType)));
  const ids = new Set(nodes.map((n) => n.id));
  return { nodes, edges: graph.edges.filter((e) => ids.has(e.source) && ids.has(e.target)) };
}

export function discLayout(graph: Graph, opts: DiscOptions = {}): DiscLayout {
  const openTypes = opts.openTypes ?? new Set<ItemType>();
  const open = opts.open ?? new Set<string>();
  const showAll = opts.showAll ?? new Set<string>();
  const maxPerTag = opts.maxPerTag ?? 8;
  const minRecDeg = opts.minRecDeg ?? 9;

  const tagWeight = new Map(graph.nodes.filter((n) => n.kind === "tag").map((t) => [t.label, t.weight]));
  const likes = graph.nodes.filter((n) => n.kind === "like" && n.itemType);
  if (likes.length === 0) return { nodes: [], links: [] };

  // 1. Cada obra vive en un tipo y, dentro de él, en un solo rasgo: el más grande que tenga.
  const byType = new Map<ItemType, Map<string, GraphNode[]>>();
  for (const n of likes) {
    const home = [...n.clusters].sort((a, b) => (tagWeight.get(b) ?? 0) - (tagWeight.get(a) ?? 0))[0];
    if (!home) continue;
    const tags = byType.get(n.itemType!) ?? new Map<string, GraphNode[]>();
    tags.set(home, [...(tags.get(home) ?? []), n]);
    byType.set(n.itemType!, tags);
  }
  for (const tags of byType.values()) for (const list of tags.values()) list.sort((a, b) => b.weight - a.weight || a.label.localeCompare(b.label));
  const types = ITEM_TYPES.filter((t) => byType.has(t));

  // Rasgos de cada tipo, del más grande al más chico.
  const tagsOf = (t: ItemType) => [...byType.get(t)!.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  const slotsOf = (id: string, n: number) => (showAll.has(id) ? n : Math.min(n, maxPerTag) + (n > maxPerTag ? 1 : 0));
  const tagWeightIn = (t: ItemType, label: string, n: number) => {
    const id = tagNodeId(t, label);
    return open.has(id) ? Math.max(3, slotsOf(id, n) * 0.5) : 1;
  };

  // 2. Sectores de tipos: los abiertos ocupan más vuelta según lo que muestran y empujan a los demás.
  const typeWeights = types.map((t) =>
    openTypes.has(t) ? Math.max(2, tagsOf(t).reduce((s, [label, list]) => s + tagWeightIn(t, label, list.length), 0) * 0.7) : 1,
  );
  const total = typeWeights.reduce((a, b) => a + b, 0);

  const nodes: DiscNode[] = [];
  const links: DiscLink[] = [];
  const angleOf = new Map<string, number>();
  let cursor = 0;
  types.forEach((t, i) => {
    const span = (360 * typeWeights[i]) / total;
    const tags = tagsOf(t);
    const count = tags.reduce((s, [, list]) => s + list.length, 0);
    const tid = typeId(t);
    const mid = norm360(cursor + span / 2);
    nodes.push({
      id: tid,
      kind: "type",
      angle: mid,
      span,
      slots: openTypes.has(t) ? tags.length : 0,
      node: { id: tid, kind: "tag", label: TYPE_PLURAL[t], itemType: t, weight: count, clusters: [] },
    });
    angleOf.set(tid, mid);

    if (openTypes.has(t)) {
      // 3. Los rasgos del tipo se reparten su sector, cada uno según lo que muestra.
      const weights = tags.map(([label, list]) => tagWeightIn(t, label, list.length));
      const wsum = weights.reduce((a, b) => a + b, 0);
      let c = cursor;
      tags.forEach(([label, list], k) => {
        const sub = (span * weights[k]) / wsum;
        const id = tagNodeId(t, label);
        const a = norm360(c + sub / 2);
        const isOpen = open.has(id);
        nodes.push({
          id,
          kind: "tag",
          angle: a,
          span: sub,
          slots: isOpen ? slotsOf(id, list.length) : 0,
          node: { id, kind: "tag", label, itemType: t, weight: list.length, clusters: [] },
        });
        angleOf.set(id, a);
        links.push({ id: `${id}->${tid}`, source: id, target: tid, kind: "tag-type" });

        if (isOpen) {
          // 4. Las obras del rasgo, repartidas en su pedacito de sector.
          const shown = showAll.has(id) ? list : list.slice(0, maxPerTag);
          const hidden = list.length - shown.length;
          const slots = shown.length + (hidden > 0 ? 1 : 0);
          const usable = sub * SECTOR_FILL;
          const at = (k2: number) => norm360(c + (sub - usable) / 2 + usable * ((k2 + 0.5) / slots));
          shown.forEach((n, k2) => {
            nodes.push({ id: n.id, kind: "like", angle: at(k2), node: n });
            angleOf.set(n.id, at(k2));
            links.push({ id: `${n.id}->${id}`, source: n.id, target: id, kind: "like-tag" });
          });
          if (hidden > 0) {
            const mid2 = `more:${id}`;
            nodes.push({ id: mid2, kind: "more", angle: at(slots - 1), node: nodes.find((x) => x.id === id)!.node, tag: id, hidden });
            links.push({ id: `${mid2}->${id}`, source: mid2, target: id, kind: "like-tag" });
          }
        }
        c += sub;
      });
    }
    cursor += span;
  });

  // 5. Recomendaciones: aparecen cuando algo de donde salen está a la vista.
  //    Un camino desde una obra visible cuenta; uno colgado de un rasgo ("tag-rec") solo si ese rasgo está abierto.
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const recs: DiscNode[] = [];
  for (const rec of graph.nodes.filter((n) => n.kind === "rec")) {
    const sources: { id: string; label?: string; kind: "path" | "tag-rec" }[] = [];
    for (const e of graph.edges.filter((x) => x.target === rec.id)) {
      if (e.kind === "tag-rec") {
        const label = byId.get(e.source)?.label;
        const tagNode = nodes.find((n) => n.kind === "tag" && n.node.label === label && open.has(n.id));
        if (tagNode) sources.push({ id: tagNode.id, label: e.label, kind: "tag-rec" });
      } else if (angleOf.has(e.source)) {
        sources.push({ id: e.source, label: e.label, kind: "path" });
      }
    }
    if (sources.length === 0) continue;
    recs.push({ id: rec.id, kind: "rec", angle: circularMean(sources.map((s) => angleOf.get(s.id)!)), node: rec });
    for (const s of sources) links.push({ id: `${s.id}->${rec.id}`, source: s.id, target: rec.id, kind: s.kind, label: s.label });
  }
  const spread = spreadAngles(recs.map((r) => r.angle), minRecDeg);
  recs.forEach((r, i) => (r.angle = spread[i]));
  nodes.push(...recs);

  return { nodes, links };
}

/** Qué nodos se iluminan al tocar uno: todo lo que está arriba (hacia vos) y abajo (hacia afuera) de él. */
export function litNodes(layout: DiscLayout, id: string): Set<string> {
  const up = (x: string) => [
    ...layout.links.filter((l) => l.source === x && (l.kind === "like-tag" || l.kind === "tag-type")).map((l) => l.target),
    ...layout.links.filter((l) => l.target === x && (l.kind === "path" || l.kind === "tag-rec")).map((l) => l.source),
  ];
  const down = (x: string) => [
    ...layout.links.filter((l) => l.target === x && (l.kind === "like-tag" || l.kind === "tag-type")).map((l) => l.source),
    ...layout.links.filter((l) => l.source === x && (l.kind === "path" || l.kind === "tag-rec")).map((l) => l.target),
  ];
  const on = new Set([id]);
  for (const step of [up, down]) {
    const queue = [id];
    while (queue.length) {
      for (const next of step(queue.shift()!)) {
        if (!on.has(next)) {
          on.add(next);
          queue.push(next);
        }
      }
    }
  }
  return on;
}

/**
 * Radios de los anillos: crecen con lo que hay a la vista para que nada quede apretado.
 * `gaps` son las unidades mínimas de arco entre vecinos de cada anillo.
 */
export function discRings(layout: DiscLayout, gaps = { type: 150, tag: 120, like: 58, rec: 66 }) {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const types = layout.nodes.filter((n) => n.kind === "type");
  const tags = layout.nodes.filter((n) => n.kind === "tag");
  const recs = layout.nodes.filter((n) => n.kind === "rec").length;

  const type = Math.max(140, (types.length * gaps.type) / (2 * Math.PI));
  let tag = type + 110;
  for (const t of types) if (t.slots && t.span) tag = Math.max(tag, (gaps.tag * t.slots) / rad(t.span));
  let like = tag + 110;
  for (const t of tags) if (t.slots && t.span) like = Math.max(like, (gaps.like * t.slots) / (rad(t.span) * SECTOR_FILL));
  const rec = Math.max(like + 100, (recs * gaps.rec) / (2 * Math.PI));
  return { type, tag, like, more: like, rec, edge: rec + 50 };
}

export type Rings = ReturnType<typeof discRings>;

/**
 * Banda (radio mínimo y máximo) en la que puede flotar cada tipo de nodo. Las bandas no se
 * superponen, así la jerarquía se mantiene siempre: vos → tipos → rasgos → obras → recomendaciones.
 */
export function ringBand(rings: Rings, kind: DiscKind): [number, number] {
  const a = (rings.tag - rings.type) / 2;
  const b = (rings.like - rings.tag) / 2;
  const c = (rings.rec - rings.like) / 2;
  switch (kind) {
    case "type":
      return [rings.type - Math.min(16, a * 0.4), rings.type + Math.min(16, a * 0.4)];
    case "tag":
      return [rings.tag - a * 0.5, rings.tag + b * 0.5];
    case "like":
    case "more":
      return [rings.like - b * 0.5, rings.like + c * 0.6];
    case "rec":
      return [rings.rec - c * 0.6, rings.rec + c * 0.8];
  }
}

/** Lleva (x, y) al punto más cercano dentro de la banda [min, max] alrededor del centro. */
export function clampToBand(x: number, y: number, [min, max]: [number, number]): [number, number] {
  const r = Math.hypot(x, y);
  if (r === 0) return [min, 0];
  const target = Math.min(max, Math.max(min, r));
  if (target === r) return [x, y];
  const f = target / r;
  return [x * f, y * f];
}
