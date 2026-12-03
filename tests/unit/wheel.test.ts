import { describe, expect, it } from "vitest";
import { buildGraph, type GraphItem } from "@/lib/graph";
import { circularMean, norm360, spreadAngles, wheelLayout } from "@/lib/wheel";
import type { ItemType } from "@/lib/types";

const item = (id: string, title: string, tags: string[], type: ItemType = "pelicula"): GraphItem => ({
  id,
  title,
  type,
  image_url: null,
  tags,
});

function sampleGraph(extraLikes = 0) {
  const likes = [
    { item: item("1", "Evangelion", ["angustia", "mechas"], "anime"), rating: 5 },
    { item: item("2", "OK Computer", ["angustia", "melancolía"], "musica"), rating: 5 },
    { item: item("3", "Kid A", ["melancolía"], "musica"), rating: 4 },
    { item: item("4", "Dune", ["épico"], "libro"), rating: 4 },
    { item: item("5", "Arrival", ["épico"]), rating: 5 },
    ...Array.from({ length: extraLikes }, (_, i) => ({ item: item(`x${i}`, `Extra ${i}`, ["angustia"]), rating: 3 })),
  ];
  return buildGraph({
    likes,
    recs: [
      { id: "r1", item: item("20", "Blade Runner 2049", []), reason: "x", path: [{ desde: "Evangelion", rasgo: "a" }, { desde: "Kid A", rasgo: "b" }] },
      { id: "r2", item: item("21", "Children of Time", [], "libro"), reason: "x", path: [{ desde: "Dune", rasgo: "c" }] },
    ],
  });
}

describe("helpers angulares", () => {
  it("norm360", () => {
    expect(norm360(-10)).toBe(350);
    expect(norm360(370)).toBe(10);
  });
  it("circularMean cruza el 0 bien", () => {
    expect(circularMean([350, 10])).toBeCloseTo(0, 5);
    expect(circularMean([80, 100])).toBeCloseTo(90, 5);
  });
  it("spreadAngles separa vecinos al mínimo pedido, también cruzando el 0", () => {
    const out = spreadAngles([358, 0, 2, 180], 6).sort((a, b) => a - b);
    const gaps = out.map((a, i) => (i === out.length - 1 ? out[0] + 360 - a : out[i + 1] - a));
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(6 - 1e-6);
  });
  it("spreadAngles reparte parejo si no entran", () => {
    expect(spreadAngles([0, 1, 2, 3], 120).length).toBe(4);
  });
});

describe("wheelLayout", () => {
  it("los sectores cubren la vuelta completa sin huecos", () => {
    const { sectors } = wheelLayout(sampleGraph());
    expect(sectors[0].start).toBe(0);
    expect(sectors.at(-1)!.end).toBeCloseTo(360, 6);
    sectors.slice(1).forEach((s, i) => expect(s.start).toBeCloseTo(sectors[i].end, 6));
  });

  it("cada gusto aparece una sola vez, en el sector de su rasgo más grande", () => {
    const { sectors } = wheelLayout(sampleGraph());
    const ids = sectors.flatMap((s) => s.items.map((i) => i.id));
    expect(new Set(ids).size).toBe(ids.length);
    // OK Computer tiene "angustia" (2) y "melancolía" (2): empate → cualquiera, pero una sola vez.
    expect(ids.filter((id) => id === "like:2")).toHaveLength(1);
  });

  it("los pósters quedan dentro de su sector", () => {
    for (const s of wheelLayout(sampleGraph()).sectors) {
      for (const it of s.items) {
        expect(it.angle).toBeGreaterThan(s.start);
        expect(it.angle).toBeLessThan(s.end);
      }
    }
  });

  it("un sector con muchas obras muestra las mejores y un '+N'", () => {
    const { sectors } = wheelLayout(sampleGraph(12), { maxPerSector: 5 });
    const s = sectors.find((x) => x.tag === "angustia")!;
    expect(s.items).toHaveLength(5);
    expect(s.hidden).toBeGreaterThan(0);
    expect(s.moreAngle).not.toBeNull();
    // Las de 5 estrellas van primero.
    expect(s.items[0].node.weight).toBe(5);
  });

  it("expandir un sector muestra todas sus obras", () => {
    const { sectors } = wheelLayout(sampleGraph(12), { maxPerSector: 5, expanded: new Set(["angustia"]) });
    const s = sectors.find((x) => x.tag === "angustia")!;
    expect(s.hidden).toBe(0);
    expect(s.items.length).toBeGreaterThan(5);
  });

  it("si no entra todo en la vuelta, achica los sectores", () => {
    const g = sampleGraph(80);
    const { sectors } = wheelLayout(g, { maxPerSector: 100, minItemDeg: 6 });
    const shown = sectors.reduce((a, s) => a + s.items.length, 0);
    expect(shown).toBeLessThanOrEqual(360 / 6);
  });

  it("la recomendación queda entre los gustos de donde sale", () => {
    const { sectors, recs } = wheelLayout(sampleGraph(), { minRecDeg: 0 });
    const angleOf = (id: string) => sectors.flatMap((s) => s.items).find((i) => i.id === id)!.angle;
    const br = recs.find((r) => r.id === "rec:20")!;
    expect(br.sources.map((s) => s.label).sort()).toEqual(["Evangelion", "Kid A"]);
    expect(br.angle).toBeCloseTo(circularMean([angleOf("like:1"), angleOf("like:3")]), 5);
  });

  it("las recomendaciones no se pisan en el anillo interior", () => {
    const { recs } = wheelLayout(sampleGraph(), { minRecDeg: 20 });
    const a = recs.map((r) => r.angle).sort((x, y) => x - y);
    for (let i = 1; i < a.length; i++) expect(a[i] - a[i - 1]).toBeGreaterThanOrEqual(20 - 1e-6);
  });

  it("sin rasgos no hay disco", () => {
    expect(wheelLayout({ nodes: [], edges: [] })).toEqual({ sectors: [], recs: [] });
  });
});

describe("tamaño del disco", async () => {
  const { chooseRadius, makeGeom } = await import("@/components/RedWheel");
  it("crece con la cantidad de obras, con piso y techo", () => {
    expect(chooseRadius(5, 2)).toBe(470);
    expect(chooseRadius(80, 5)).toBeGreaterThan(chooseRadius(40, 5));
    expect(chooseRadius(10000, 0)).toBe(1500);
  });
  it("hay lugar para las recomendaciones del anillo interior", () => {
    const g = makeGeom(chooseRadius(10, 30));
    const circumference = 2 * Math.PI * g.R_REC;
    expect(circumference / 30).toBeGreaterThanOrEqual(100 - 1e-6);
  });
  it("el borde del disco queda apenas debajo del techo", () => {
    const g = makeGeom(600);
    expect(g.CY - g.R_EDGE).toBe(24);
  });
});
