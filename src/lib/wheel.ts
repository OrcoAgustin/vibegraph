import type { Graph, GraphNode } from "./graph";

// Distribuye la red sobre un disco (estilo CD):
//   anillo exterior → tus gustos, agrupados en sectores (uno por rasgo)
//   anillo medio    → el nombre del rasgo
//   anillo interior → las recomendaciones, ubicadas entre los gustos de donde salen
// Ángulos en grados, 0 = arriba, sentido horario. Función pura: se testea sin DOM.

export type WheelItem = { id: string; angle: number; node: GraphNode };

export type WheelSector = {
  tag: string;
  start: number;
  end: number;
  mid: number;
  items: WheelItem[];
  /** Obras del sector que no entran (se muestran como "+N"). */
  hidden: number;
  /** Ángulo donde va el "+N" (si hidden > 0). */
  moreAngle: number | null;
};

export type WheelRec = {
  id: string;
  angle: number;
  node: GraphNode;
  sources: { id: string; angle: number; label: string; reason?: string }[];
};

export type WheelLayout = { sectors: WheelSector[]; recs: WheelRec[] };

export type WheelOptions = {
  maxPerSector?: number;
  expanded?: Set<string>;
  /** Ángulo mínimo por póster en el anillo exterior. */
  minItemDeg?: number;
  /** Ángulo mínimo entre recomendaciones del anillo interior. */
  minRecDeg?: number;
  padDeg?: number;
  minSectorDeg?: number;
};

export const norm360 = (a: number) => ((a % 360) + 360) % 360;

/** Promedio circular: el promedio de 350° y 10° es 0°, no 180°. */
export function circularMean(angles: number[]): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const s = angles.reduce((acc, a) => acc + Math.sin(rad(a)), 0);
  const c = angles.reduce((acc, a) => acc + Math.cos(rad(a)), 0);
  return norm360((Math.atan2(s, c) * 180) / Math.PI);
}

/** Separa ángulos ordenados para que haya al menos `gap` entre vecinos (circular). */
export function spreadAngles(angles: number[], gap: number): number[] {
  const n = angles.length;
  if (n < 2) return angles.map(norm360);
  if (n * gap >= 360) return angles.map((_, i) => norm360((360 / n) * i + angles[0]));
  const order = angles.map((a, i) => ({ a: norm360(a), i })).sort((x, y) => x.a - y.a);
  const out = order.map((o) => o.a);
  for (let pass = 0; pass < 50; pass++) {
    let moved = false;
    for (let k = 0; k < n; k++) {
      const next = (k + 1) % n;
      let d = out[next] - out[k];
      if (next === 0) d += 360;
      if (d < gap - 1e-6) {
        const push = (gap - d) / 2;
        out[k] -= push;
        out[next] += push;
        moved = true;
      }
    }
    if (!moved) break;
  }
  const result = new Array<number>(n);
  order.forEach((o, k) => (result[o.i] = norm360(out[k])));
  return result;
}

export function wheelLayout(graph: Graph, opts: WheelOptions = {}): WheelLayout {
  const maxPerSector = opts.maxPerSector ?? 8;
  const expanded = opts.expanded ?? new Set<string>();
  const minItemDeg = opts.minItemDeg ?? 5.5;
  const minRecDeg = opts.minRecDeg ?? 7;
  const pad = opts.padDeg ?? 2;
  const minSector = opts.minSectorDeg ?? 14;

  const tags = graph.nodes.filter((n) => n.kind === "tag");
  if (tags.length === 0) return { sectors: [], recs: [] };
  const tagWeight = new Map(tags.map((t) => [t.label, t.weight]));

  // 1. Cada gusto vive en un solo sector: su rasgo más grande.
  const members = new Map<string, GraphNode[]>(tags.map((t) => [t.label, []]));
  for (const n of graph.nodes) {
    if (n.kind !== "like") continue;
    const home = [...n.clusters].sort((a, b) => (tagWeight.get(b) ?? 0) - (tagWeight.get(a) ?? 0))[0];
    members.get(home)?.push(n);
  }
  for (const list of members.values()) list.sort((a, b) => b.weight - a.weight || a.label.localeCompare(b.label));
  const sectorTags = tags.filter((t) => (members.get(t.label)?.length ?? 0) > 0);

  // 2. Cuántos pósters entran: si no alcanza la vuelta, se achican los sectores no expandidos.
  const shown = new Map(
    sectorTags.map((t) => {
      const len = members.get(t.label)!.length;
      return [t.label, expanded.has(t.label) ? len : Math.min(len, maxPerSector)];
    }),
  );
  const slots = (tag: string) => shown.get(tag)! + (shown.get(tag)! < members.get(tag)!.length ? 1 : 0);
  const demand = () =>
    sectorTags.reduce((acc, t) => acc + Math.max(minSector, slots(t.label) * minItemDeg + 2 * pad), 0);
  while (demand() > 360) {
    const shrinkable = sectorTags
      .filter((t) => !expanded.has(t.label) && shown.get(t.label)! > 2)
      .sort((a, b) => shown.get(b.label)! - shown.get(a.label)!);
    if (shrinkable.length === 0) break;
    shown.set(shrinkable[0].label, shown.get(shrinkable[0].label)! - 1);
  }

  // 3. Ancho de cada sector proporcional a lo que muestra, normalizado a 360°.
  const raw = sectorTags.map((t) => Math.max(minSector, slots(t.label) * minItemDeg + 2 * pad));
  const total = raw.reduce((a, b) => a + b, 0);
  const widths = raw.map((w) => (w * 360) / total);

  const sectors: WheelSector[] = [];
  const likeAngle = new Map<string, number>();
  let cursor = 0;
  sectorTags.forEach((t, i) => {
    const start = cursor;
    const end = cursor + widths[i];
    cursor = end;
    const list = members.get(t.label)!;
    const count = shown.get(t.label)!;
    const hidden = list.length - count;
    const n = slots(t.label);
    const step = (end - start - 2 * pad) / n;
    const items = list.slice(0, count).map((node, k) => {
      const angle = start + pad + step * (k + 0.5);
      likeAngle.set(node.id, angle);
      return { id: node.id, angle, node };
    });
    const moreAngle = hidden > 0 ? start + pad + step * (count + 0.5) : null;
    // Los gustos ocultos apuntan al "+N" para que sus caminos sigan teniendo origen.
    for (const node of list.slice(count)) likeAngle.set(node.id, moreAngle!);
    sectors.push({ tag: t.label, start, end, mid: (start + end) / 2, items, hidden, moreAngle });
  });
  const sectorMid = new Map(sectors.map((s) => [`tag:${s.tag}`, s.mid]));
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));

  // 4. Recomendaciones: en el promedio de sus orígenes, separadas entre sí.
  const recNodes = graph.nodes.filter((n) => n.kind === "rec");
  const recs: WheelRec[] = [];
  for (const node of recNodes) {
    const sources = graph.edges
      .filter((e) => e.target === node.id)
      .map((e) => {
        const angle = likeAngle.get(e.source) ?? sectorMid.get(e.source);
        return angle === undefined
          ? null
          : { id: e.source, angle, label: byId.get(e.source)?.label ?? "", reason: e.label };
      })
      .filter((s): s is NonNullable<typeof s> => s !== null);
    if (sources.length === 0) continue;
    recs.push({ id: node.id, node, sources, angle: circularMean(sources.map((s) => s.angle)) });
  }
  const spread = spreadAngles(
    recs.map((r) => r.angle),
    minRecDeg,
  );
  recs.forEach((r, i) => (r.angle = spread[i]));

  return { sectors, recs };
}
