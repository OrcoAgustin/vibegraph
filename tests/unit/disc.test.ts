import { describe, expect, it } from "vitest";
import { buildGraph, type GraphItem } from "@/lib/graph";
import { discLayout, filterGraph, litNodes } from "@/lib/disc";
import { norm360 } from "@/lib/wheel";
import type { ItemType } from "@/lib/types";

const item = (id: string, title: string, tags: string[], type: ItemType = "pelicula"): GraphItem => ({
  id,
  title,
  type,
  image_url: null,
  tags,
});

function sampleGraph(extraLikes = 0) {
  return buildGraph({
    likes: [
      { item: item("1", "Evangelion", ["angustia", "mechas"], "anime"), rating: 5 },
      { item: item("2", "OK Computer", ["angustia", "melancolía"], "musica"), rating: 5 },
      { item: item("3", "Kid A", ["melancolía"], "musica"), rating: 4 },
      { item: item("4", "Dune", ["épico"], "libro"), rating: 4 },
      { item: item("5", "Arrival", ["épico"]), rating: 5 },
      ...Array.from({ length: extraLikes }, (_, i) => ({ item: item(`x${i}`, `Extra ${i}`, ["angustia"]), rating: 3 })),
    ],
    recs: [
      { id: "r1", item: item("20", "Blade Runner 2049", []), reason: "x", path: [{ desde: "Evangelion", rasgo: "a" }, { desde: "Kid A", rasgo: "b" }] },
      { id: "r2", item: item("21", "Children of Time", [], "libro"), reason: "x", path: [{ desde: "Dune", rasgo: "c" }] },
    ],
  });
}

const kinds = (l: ReturnType<typeof discLayout>, k: string) => l.nodes.filter((n) => n.kind === k);
const angleOf = (l: ReturnType<typeof discLayout>, id: string) => l.nodes.find((n) => n.id === id)!.angle;
const gap = (a: number, b: number) => {
  const d = norm360(a - b);
  return Math.min(d, 360 - d);
};

describe("discLayout", () => {
  it("cerrado: solo se ven los rasgos, sin gustos ni recomendaciones", () => {
    const l = discLayout(sampleGraph());
    expect(kinds(l, "tag").length).toBeGreaterThan(0);
    expect(kinds(l, "like")).toHaveLength(0);
    expect(kinds(l, "rec")).toHaveLength(0);
    expect(l.links).toHaveLength(0);
  });

  it("abrir un rasgo muestra sus gustos y las recomendaciones que salen de ellos", () => {
    const l = discLayout(sampleGraph(), { open: new Set(["épico"]) });
    expect(kinds(l, "like").map((n) => n.node.label).sort()).toEqual(["Arrival", "Dune"]);
    expect(kinds(l, "rec").map((n) => n.node.label)).toEqual(["Children of Time"]);
    expect(l.links.find((x) => x.target === "rec:21")?.label).toBe("c");
  });

  it("un rasgo abierto ocupa más vuelta y sus gustos quedan cerca de él", () => {
    const closed = discLayout(sampleGraph());
    const opened = discLayout(sampleGraph(), { open: new Set(["épico"]) });
    const tags = kinds(opened, "tag");
    const i = tags.findIndex((t) => t.node.label === "épico");
    const prev = tags[(i - 1 + tags.length) % tags.length];
    const next = tags[(i + 1) % tags.length];
    const closedTags = kinds(closed, "tag");
    const ci = closedTags.findIndex((t) => t.node.label === "épico");
    const cPrev = closedTags[(ci - 1 + closedTags.length) % closedTags.length];
    expect(gap(angleOf(opened, "tag:épico"), prev.angle)).toBeGreaterThan(gap(angleOf(closed, "tag:épico"), cPrev.angle));
    for (const like of kinds(opened, "like")) expect(gap(like.angle, angleOf(opened, "tag:épico"))).toBeLessThan(gap(like.angle, next.angle));
  });

  it("cada gusto aparece una sola vez aunque tenga varios rasgos", () => {
    const l = discLayout(sampleGraph(), { open: new Set(["angustia", "melancolía", "mechas"]) });
    const ids = kinds(l, "like").map((n) => n.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("con muchas obras muestra un '+N' y se puede pedir verlas todas", () => {
    const g = sampleGraph(12);
    const l = discLayout(g, { open: new Set(["angustia"]), maxPerTag: 5 });
    const more = kinds(l, "more");
    expect(more).toHaveLength(1);
    expect(more[0].hidden).toBe(14 - 5);
    const all = discLayout(g, { open: new Set(["angustia"]), showAll: new Set(["angustia"]), maxPerTag: 5 });
    expect(kinds(all, "more")).toHaveLength(0);
    expect(kinds(all, "like")).toHaveLength(14);
  });

  it("una recomendación con caminos desde dos rasgos abiertos cae entre los dos", () => {
    const l = discLayout(sampleGraph(), { open: new Set(["angustia", "melancolía"]), minRecDeg: 0 });
    const rec = angleOf(l, "rec:20");
    const a = angleOf(l, "like:1");
    const b = angleOf(l, "like:3");
    expect(gap(rec, a)).toBeLessThan(gap(a, b));
    expect(gap(rec, b)).toBeLessThan(gap(a, b));
    expect(l.links.filter((x) => x.target === "rec:20")).toHaveLength(2);
  });

  it("filterGraph saca obras de los tipos apagados", () => {
    const f = filterGraph(sampleGraph(), new Set<ItemType>(["libro"]));
    const l = discLayout(f, { open: new Set(["épico"]) });
    expect(kinds(l, "like").map((n) => n.node.label)).toEqual(["Dune"]);
  });

  it("red vacía", () => {
    expect(discLayout({ nodes: [], edges: [] })).toEqual({ nodes: [], links: [] });
  });
});

describe("litNodes", () => {
  it("una recomendación ilumina sus gustos de origen y los rasgos de esos gustos", () => {
    const l = discLayout(sampleGraph(), { open: new Set(["angustia", "melancolía"]) });
    const on = litNodes(l, "rec:20");
    expect(on.has("like:1")).toBe(true);
    expect(on.has("like:3")).toBe(true);
    expect(on.has("tag:angustia")).toBe(true);
    expect(on.has("like:2")).toBe(false);
  });

  it("un rasgo ilumina sus gustos y lo que se recomienda desde ellos", () => {
    const l = discLayout(sampleGraph(), { open: new Set(["épico"]) });
    const on = litNodes(l, "tag:épico");
    expect([...on].sort()).toEqual(["like:4", "like:5", "rec:21", "tag:épico"].sort());
  });
});

describe("anillos de la jerarquía", async () => {
  const { clampToBand, discRings, ringBand } = await import("@/lib/disc");

  it("las bandas no se pisan: categorías < lo que viste < recomendaciones", () => {
    const rings = discRings(discLayout(sampleGraph(12), { open: new Set(["angustia", "épico"]) }));
    const tag = ringBand(rings, "tag");
    const like = ringBand(rings, "like");
    const rec = ringBand(rings, "rec");
    expect(tag[0]).toBeGreaterThan(0);
    expect(tag[1]).toBeLessThan(like[0]);
    expect(like[1]).toBeLessThan(rec[0]);
  });

  it("clampToBand lleva el punto a la banda sin cambiarle el ángulo", () => {
    const [x, y] = clampToBand(300, 400, [100, 200]); // radio 500 → 200
    expect(Math.hypot(x, y)).toBeCloseTo(200);
    expect(Math.atan2(y, x)).toBeCloseTo(Math.atan2(400, 300));
    expect(clampToBand(120, 0, [100, 200])).toEqual([120, 0]);
    expect(Math.hypot(...clampToBand(0, 0, [100, 200]))).toBeCloseTo(100);
  });
});
