import { describe, expect, it } from "vitest";
import { buildGraph, type GraphItem } from "@/lib/graph";
import { clampToBand, discLayout, discRings, filterGraph, litNodes, ringBand, tagNodeId, typeId } from "@/lib/disc";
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
      { item: item("6", "Persona", ["angustia"]), rating: 5 },
      ...Array.from({ length: extraLikes }, (_, i) => ({ item: item(`x${i}`, `Extra ${i}`, ["angustia"]), rating: 3 })),
    ],
    recs: [
      { id: "r1", item: item("20", "Blade Runner 2049", []), reason: "x", path: [{ desde: "Evangelion", rasgo: "a" }, { desde: "Kid A", rasgo: "b" }] },
      { id: "r2", item: item("21", "Children of Time", [], "libro"), reason: "x", path: [{ desde: "Dune", rasgo: "c" }] },
    ],
  });
}

type L = ReturnType<typeof discLayout>;
const kinds = (l: L, k: string) => l.nodes.filter((n) => n.kind === k);
const labels = (l: L, k: string) => kinds(l, k).map((n) => n.node.label).sort();
const angleOf = (l: L, id: string) => l.nodes.find((n) => n.id === id)!.angle;
const gap = (a: number, b: number) => {
  const d = norm360(a - b);
  return Math.min(d, 360 - d);
};

describe("discLayout (vos → tipos → rasgos → obras → recomendaciones)", () => {
  it("cerrado: solo se ven los tipos que tienen obras", () => {
    const l = discLayout(sampleGraph());
    expect(labels(l, "type")).toEqual(["Anime", "Libros", "Música", "Películas"]);
    expect(kinds(l, "tag")).toHaveLength(0);
    expect(kinds(l, "like")).toHaveLength(0);
    expect(kinds(l, "rec")).toHaveLength(0);
  });

  it("el número de cada tipo es cuántas obras tuyas tiene", () => {
    const l = discLayout(sampleGraph());
    expect(l.nodes.find((n) => n.id === typeId("pelicula"))!.node.weight).toBe(2);
    expect(l.nodes.find((n) => n.id === typeId("musica"))!.node.weight).toBe(2);
  });

  it("abrir un tipo muestra solo sus rasgos, con la cantidad de obras de ese tipo", () => {
    const l = discLayout(sampleGraph(), { openTypes: new Set(["pelicula"]) });
    expect(labels(l, "tag")).toEqual(["angustia", "épico"]);
    expect(kinds(l, "tag").every((t) => t.node.itemType === "pelicula")).toBe(true);
    expect(kinds(l, "tag").find((t) => t.node.label === "angustia")!.node.weight).toBe(1);
    expect(kinds(l, "like")).toHaveLength(0);
  });

  it("un mismo rasgo aparece por separado en cada tipo que lo tiene", () => {
    const l = discLayout(sampleGraph(), { openTypes: new Set(["pelicula", "anime"]) });
    const angustia = kinds(l, "tag").filter((t) => t.node.label === "angustia").map((t) => t.id).sort();
    expect(angustia).toEqual([tagNodeId("anime", "angustia"), tagNodeId("pelicula", "angustia")]);
  });

  it("abrir un rasgo muestra sus obras y las recomendaciones que salen de ellas", () => {
    const id = tagNodeId("libro", "épico");
    const l = discLayout(sampleGraph(), { openTypes: new Set(["libro"]), open: new Set([id]) });
    expect(labels(l, "like")).toEqual(["Dune"]);
    expect(labels(l, "rec")).toEqual(["Children of Time"]);
    expect(l.links.find((x) => x.target === "rec:21")?.label).toBe("c");
    expect(l.links).toContainEqual(expect.objectContaining({ source: "like:4", target: id, kind: "like-tag" }));
    expect(l.links).toContainEqual(expect.objectContaining({ source: id, target: typeId("libro"), kind: "tag-type" }));
  });

  it("un rasgo abierto con un tipo cerrado no muestra nada (primero se abre el tipo)", () => {
    const l = discLayout(sampleGraph(), { open: new Set([tagNodeId("libro", "épico")]) });
    expect(kinds(l, "like")).toHaveLength(0);
  });

  it("un tipo abierto ocupa más vuelta y sus rasgos quedan cerca de él", () => {
    const closed = discLayout(sampleGraph());
    const opened = discLayout(sampleGraph(), { openTypes: new Set(["pelicula"]) });
    const others = (l: L) => kinds(l, "type").filter((t) => t.id !== typeId("pelicula"));
    const nearest = (l: L) => Math.min(...others(l).map((t) => gap(t.angle, angleOf(l, typeId("pelicula")))));
    expect(nearest(opened)).toBeGreaterThan(nearest(closed));
    for (const tag of kinds(opened, "tag")) {
      const toOwn = gap(tag.angle, angleOf(opened, typeId("pelicula")));
      for (const t of others(opened)) expect(toOwn).toBeLessThan(gap(tag.angle, t.angle));
    }
  });

  it("con muchas obras muestra un '+N' y se puede pedir verlas todas", () => {
    const g = sampleGraph(12);
    const id = tagNodeId("pelicula", "angustia");
    const base = { openTypes: new Set<ItemType>(["pelicula"]), open: new Set([id]), maxPerTag: 5 };
    const l = discLayout(g, base);
    expect(kinds(l, "more")).toHaveLength(1);
    expect(kinds(l, "more")[0].hidden).toBe(13 - 5);
    const all = discLayout(g, { ...base, showAll: new Set([id]) });
    expect(kinds(all, "more")).toHaveLength(0);
    expect(kinds(all, "like")).toHaveLength(13);
  });

  it("una recomendación con caminos desde dos tipos cae entre los dos", () => {
    const l = discLayout(sampleGraph(), {
      openTypes: new Set(["anime", "musica"]),
      open: new Set([tagNodeId("anime", "angustia"), tagNodeId("musica", "melancolía")]),
      minRecDeg: 0,
    });
    const rec = angleOf(l, "rec:20");
    const a = angleOf(l, "like:1");
    const b = angleOf(l, "like:3");
    expect(gap(rec, a)).toBeLessThanOrEqual(gap(a, b));
    expect(gap(rec, b)).toBeLessThanOrEqual(gap(a, b));
    expect(l.links.filter((x) => x.target === "rec:20")).toHaveLength(2);
  });

  it("filterGraph saca los tipos apagados del disco", () => {
    const l = discLayout(filterGraph(sampleGraph(), new Set<ItemType>(["libro"])));
    expect(labels(l, "type")).toEqual(["Libros"]);
  });

  it("red vacía", () => {
    expect(discLayout({ nodes: [], edges: [] })).toEqual({ nodes: [], links: [] });
  });
});

describe("litNodes", () => {
  const all = discLayout(sampleGraph(), {
    openTypes: new Set(["anime", "musica", "libro"]),
    open: new Set([tagNodeId("anime", "angustia"), tagNodeId("musica", "melancolía"), tagNodeId("libro", "épico")]),
  });

  it("una recomendación ilumina sus obras de origen, sus rasgos y sus tipos", () => {
    const on = litNodes(all, "rec:20");
    for (const id of ["like:1", "like:3", tagNodeId("anime", "angustia"), tagNodeId("musica", "melancolía"), typeId("anime"), typeId("musica")]) {
      expect(on.has(id)).toBe(true);
    }
    expect(on.has("like:4")).toBe(false);
    expect(on.has(typeId("libro"))).toBe(false);
  });

  it("un tipo ilumina todo lo que cuelga de él", () => {
    const on = litNodes(all, typeId("libro"));
    expect([...on].sort()).toEqual([typeId("libro"), tagNodeId("libro", "épico"), "like:4", "rec:21"].sort());
  });
});

describe("anillos de la jerarquía", () => {
  it("abrir cosas agranda los anillos de afuera", () => {
    const g = sampleGraph(30);
    const id = tagNodeId("pelicula", "angustia");
    const closed = discRings(discLayout(g));
    const opened = discRings(discLayout(g, { openTypes: new Set(["pelicula"]), open: new Set([id]), showAll: new Set([id]) }));
    expect(opened.like).toBeGreaterThan(closed.like);
  });

  it("las bandas no se pisan: tipos < rasgos < obras < recomendaciones", () => {
    const rings = discRings(discLayout(sampleGraph(12), { openTypes: new Set(["pelicula"]) }));
    const [type, tag, like, rec] = (["type", "tag", "like", "rec"] as const).map((k) => ringBand(rings, k));
    expect(type[0]).toBeGreaterThan(60);
    expect(type[1]).toBeLessThan(tag[0]);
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
