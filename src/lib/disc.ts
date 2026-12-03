import type { Graph, GraphNode } from "./graph";
import { circularMean, norm360, spreadAngles } from "./wheel";
import type { ItemType } from "./types";

// La red como un disco que se abre hacia afuera:
//   centro         → vos
//   anillo 1 (tag) → tus rasgos, siempre visibles
//   anillo 2 (like)→ los gustos de los rasgos que abriste
//   anillo 3 (rec) → las recomendaciones que salen de lo visible (lo nuevo queda en el borde)
// Esto calcula a qué ángulo "quiere ir" cada nodo; la física (d3-force) lo hace flotar alrededor.
// Ángulos en grados, 0 = arriba, sentido horario. Función pura: se testea sin DOM.

export type DiscKind = "tag" | "like" | "rec" | "more";

export type DiscNode = {
  id: string;
  kind: DiscKind;
  angle: number;
  node: GraphNode;
  /** Solo para "more": el rasgo al que pertenece y cuántas obras esconde. */
  tag?: string;
  hidden?: number;
  /** Solo para "tag": grados de vuelta que ocupa su sector y cuántos lugares usa abierto. */
  span?: number;
  slots?: number;
};

/** Fracción del sector que ocupan las obras de un rasgo abierto (el resto es aire entre sectores). */
export const SECTOR_FILL = 0.8;

/**
 * Radios de los anillos: crecen con lo que hay a la vista para que nada quede apretado.
 * `gap*` son las unidades mínimas de arco entre vecinos.
 */
export function discRings(layout: DiscLayout, gaps = { tag: 150, like: 58, rec: 66 }) {
  const tags = layout.nodes.filter((n) => n.kind === "tag");
  const recs = layout.nodes.filter((n) => n.kind === "rec").length;
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const tag = Math.max(128, (tags.length * gaps.tag) / (2 * Math.PI));
  let like = tag + 112;
  for (const t of tags) {
    if (!t.slots || !t.span) continue;
    like = Math.max(like, (gaps.like * t.slots) / (rad(t.span) * SECTOR_FILL));
  }
  const rec = Math.max(like + 100, (recs * gaps.rec) / (2 * Math.PI));
  return { tag, like, more: like, rec, edge: rec + 50 };
}

export type DiscLink = {
  id: string;
  source: string;
  target: string;
  kind: "like-tag" | "path" | "tag-rec";
  label?: string;
};

export type DiscLayout = { nodes: DiscNode[]; links: DiscLink[] };

export type DiscOptions = {
  /** Rasgos abiertos (por label). */
  open?: Set<string>;
  /** Rasgos donde se pidió ver todas las obras (por label). */
  showAll?: Set<string>;
  maxPerTag?: number;
  /** Cuánto más ángulo ocupa un rasgo abierto que uno cerrado. */
  openWeight?: number;
  /** Separación mínima entre recomendaciones, en grados. */
  minRecDeg?: number;
};

const tagId = (label: string) => `tag:${label}`;

/** Saca de la red los nodos de tipos filtrados (y sus aristas). */
export function filterGraph(graph: Graph, types: Set<ItemType>): Graph {
  const nodes = graph.nodes.filter((n) => n.kind === "tag" || (n.itemType && types.has(n.itemType)));
  const ids = new Set(nodes.map((n) => n.id));
  return { nodes, edges: graph.edges.filter((e) => ids.has(e.source) && ids.has(e.target)) };
}

export function discLayout(graph: Graph, opts: DiscOptions = {}): DiscLayout {
  const open = opts.open ?? new Set<string>();
  const showAll = opts.showAll ?? new Set<string>();
  const maxPerTag = opts.maxPerTag ?? 8;
  const openWeight = opts.openWeight ?? 3;
  const minRecDeg = opts.minRecDeg ?? 9;

  const tags = graph.nodes.filter((n) => n.kind === "tag");
  if (tags.length === 0) return { nodes: [], links: [] };
  const tagWeight = new Map(tags.map((t) => [t.label, t.weight]));

  // 1. Cada gusto vive en un solo rasgo: el más grande que tenga.
  const members = new Map<string, GraphNode[]>(tags.map((t) => [t.label, []]));
  for (const n of graph.nodes) {
    if (n.kind !== "like") continue;
    const home = [...n.clusters].sort((a, b) => (tagWeight.get(b) ?? 0) - (tagWeight.get(a) ?? 0))[0];
    members.get(home)?.push(n);
  }
  for (const list of members.values()) list.sort((a, b) => b.weight - a.weight || a.label.localeCompare(b.label));
  const homeTags = tags.filter((t) => (members.get(t.label)?.length ?? 0) > 0);
  if (homeTags.length === 0) return { nodes: [], links: [] };

  // 2. Sectores: los rasgos abiertos ocupan más vuelta (según cuánto muestran) y empujan a los demás.
  const slotsOf = (label: string) => {
    const n = members.get(label)!.length;
    return showAll.has(label) ? n : Math.min(n, maxPerTag) + (n > maxPerTag ? 1 : 0);
  };
  const weights = homeTags.map((t) => (open.has(t.label) ? Math.max(openWeight, slotsOf(t.label) * 0.5) : 1));
  const total = weights.reduce((a, b) => a + b, 0);
  const nodes: DiscNode[] = [];
  const angleOf = new Map<string, number>();
  let cursor = 0;
  homeTags.forEach((t, i) => {
    const span = (360 * weights[i]) / total;
    const mid = norm360(cursor + span / 2);
    nodes.push({ id: t.id, kind: "tag", angle: mid, node: t, span, slots: open.has(t.label) ? slotsOf(t.label) : 0 });
    angleOf.set(t.id, mid);

    if (open.has(t.label)) {
      const list = members.get(t.label)!;
      const shown = showAll.has(t.label) ? list : list.slice(0, maxPerTag);
      const hidden = list.length - shown.length;
      const slots = shown.length + (hidden > 0 ? 1 : 0);
      const usable = span * SECTOR_FILL;
      shown.forEach((n, k) => {
        const a = norm360(cursor + (span - usable) / 2 + usable * ((k + 0.5) / slots));
        nodes.push({ id: n.id, kind: "like", angle: a, node: n });
        angleOf.set(n.id, a);
      });
      if (hidden > 0) {
        const a = norm360(cursor + (span - usable) / 2 + usable * ((slots - 0.5) / slots));
        nodes.push({ id: `more:${t.label}`, kind: "more", angle: a, node: t, tag: t.label, hidden });
      }
    }
    cursor += span;
  });

  // 3. Aristas gusto → rasgo para lo visible.
  const links: DiscLink[] = [];
  for (const n of nodes) {
    if (n.kind === "like") {
      const home = tags.find((t) => members.get(t.label)!.includes(n.node))!;
      links.push({ id: `${n.id}->${home.id}`, source: n.id, target: home.id, kind: "like-tag" });
    }
    if (n.kind === "more") links.push({ id: `${n.id}->${tagId(n.tag!)}`, source: n.id, target: tagId(n.tag!), kind: "like-tag" });
  }

  // 4. Recomendaciones: aparecen cuando algo de donde salen está a la vista.
  //    Un camino desde un gusto visible cuenta; uno colgado de un rasgo ("tag-rec") solo si ese rasgo está abierto.
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const recs: DiscNode[] = [];
  for (const rec of graph.nodes.filter((n) => n.kind === "rec")) {
    const incoming = graph.edges.filter((e) => e.target === rec.id);
    const visible = incoming.filter((e) => {
      if (e.kind === "tag-rec") return open.has(byId.get(e.source)?.label ?? "");
      return angleOf.has(e.source);
    });
    if (visible.length === 0) continue;
    recs.push({ id: rec.id, kind: "rec", angle: circularMean(visible.map((e) => angleOf.get(e.source)!)), node: rec });
    for (const e of visible) links.push({ id: `${e.source}->${rec.id}`, source: e.source, target: rec.id, kind: e.kind === "tag-rec" ? "tag-rec" : "path", label: e.label });
  }
  const spread = spreadAngles(recs.map((r) => r.angle), minRecDeg);
  recs.forEach((r, i) => (r.angle = spread[i]));
  nodes.push(...recs);

  return { nodes, links };
}

/** Qué nodos se iluminan al tocar uno: su camino hacia adentro y hacia afuera. */
export function litNodes(layout: DiscLayout, id: string): Set<string> {
  const on = new Set([id]);
  const kind = layout.nodes.find((n) => n.id === id)?.kind;
  const into = (target: string) => layout.links.filter((l) => l.target === target);
  const out = (source: string) => layout.links.filter((l) => l.source === source);
  if (kind === "rec") {
    for (const l of into(id)) {
      on.add(l.source);
      for (const up of out(l.source)) if (up.kind === "like-tag") on.add(up.target);
    }
  } else if (kind === "like") {
    for (const l of out(id)) on.add(l.target);
  } else if (kind === "tag") {
    for (const l of into(id)) on.add(l.source);
    for (const l of layout.links) if ((l.kind === "path" && on.has(l.source)) || (l.kind === "tag-rec" && l.source === id)) on.add(l.target);
  }
  return on;
}

export type Rings = ReturnType<typeof discRings>;

/**
 * Banda (radio mínimo y máximo) en la que puede flotar cada tipo de nodo. Las bandas no se
 * superponen, así la jerarquía se mantiene siempre: vos → categorías → lo que viste → recomendaciones.
 */
export function ringBand(rings: Rings, kind: DiscKind): [number, number] {
  const gapIn = (rings.like - rings.tag) / 2; // mitad del espacio entre categorías y obras
  const gapOut = (rings.rec - rings.like) / 2; // mitad del espacio entre obras y recomendaciones
  switch (kind) {
    case "tag":
      return [rings.tag - Math.min(18, gapIn * 0.4), rings.tag + Math.min(18, gapIn * 0.4)];
    case "like":
    case "more":
      return [rings.like - gapIn * 0.6, rings.like + gapOut * 0.6];
    case "rec":
      return [rings.rec - gapOut * 0.6, rings.rec + gapOut * 0.8];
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
