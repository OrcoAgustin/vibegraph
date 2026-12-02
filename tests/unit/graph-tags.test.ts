import { describe, expect, it } from "vitest";
import { buildGraph, OTHER_TAG, type GraphItem } from "@/lib/graph";
import { buildTagPrompt, parseTagLines } from "@/lib/tags";
import { isNodeVisible } from "@/components/RedGraph";
import type { ItemType } from "@/lib/types";

const item = (id: string, title: string, tags: string[] | null, type: ItemType = "pelicula"): GraphItem => ({
  id,
  title,
  type,
  image_url: null,
  tags,
});

describe("buildGraph", () => {
  const likes = [
    { item: item("1", "Evangelion", ["angustia existencial", "mechas"], "anime"), rating: 5 },
    { item: item("2", "OK Computer", ["angustia existencial", "melancolía"], "musica"), rating: 5 },
    { item: item("3", "Dune", ["ciencia ficción"], "libro"), rating: 4 },
    { item: item("4", "Cats", ["musical"]), rating: 1 }, // no le gustó: no entra a la red
    { item: item("5", "Sin tags", null), rating: null },
  ];

  it("arma clusters con los rasgos de lo que te gusta y excluye lo puntuado bajo", () => {
    const g = buildGraph({ likes, recs: [] });
    const tags = g.nodes.filter((n) => n.kind === "tag").map((n) => n.label);
    expect(tags).toContain("angustia existencial");
    expect(tags).not.toContain("musical");
    expect(g.nodes.find((n) => n.label === "Cats")).toBeUndefined();
  });

  it("el tamaño del cluster es la cantidad de obras", () => {
    const g = buildGraph({ likes, recs: [] });
    expect(g.nodes.find((n) => n.id === "tag:angustia existencial")?.weight).toBe(2);
  });

  it("las obras sin rasgos van a 'sin agrupar'", () => {
    const g = buildGraph({ likes, recs: [] });
    expect(g.nodes.find((n) => n.label === "Sin tags")?.clusters).toEqual([OTHER_TAG]);
    expect(g.edges).toContainEqual(expect.objectContaining({ source: "like:5", target: `tag:${OTHER_TAG}` }));
  });

  it("conecta la recomendación con los gustos de su camino, con el rasgo como etiqueta", () => {
    const g = buildGraph({
      likes,
      recs: [
        {
          id: "r1",
          item: item("9", "Blade Runner 2049", null),
          reason: "x",
          path: [
            { desde: "Evangelion", rasgo: "soledad y tecnología" },
            { desde: "ok computer", rasgo: "melancolía" },
          ],
        },
      ],
    });
    const edges = g.edges.filter((e) => e.target === "rec:9");
    expect(edges.map((e) => [e.source, e.label])).toEqual([
      ["like:1", "soledad y tecnología"],
      ["like:2", "melancolía"],
    ]);
    // La recomendación hereda los clusters de los gustos de donde sale.
    expect(g.nodes.find((n) => n.id === "rec:9")?.clusters).toEqual(
      expect.arrayContaining(["angustia existencial"]),
    );
  });

  it("si el camino no matchea, cuelga la recomendación de sus rasgos", () => {
    const g = buildGraph({
      likes,
      recs: [{ id: "r1", item: item("9", "Arrival", ["ciencia ficción"]), reason: "x", path: [{ desde: "Otra cosa", rasgo: "y" }] }],
    });
    expect(g.edges).toContainEqual(expect.objectContaining({ source: "tag:ciencia ficción", target: "rec:9", kind: "tag-rec" }));
  });

  it("descarta recomendaciones sin ninguna conexión y las que ya son gustos", () => {
    const g = buildGraph({
      likes,
      recs: [
        { id: "r1", item: item("9", "Suelta", ["nada que ver"]), reason: "x", path: [] },
        { id: "r2", item: item("1", "Evangelion", null), reason: "x", path: [{ desde: "OK Computer", rasgo: "y" }] },
      ],
    });
    expect(g.nodes.filter((n) => n.kind === "rec")).toHaveLength(0);
  });

  it("todas las aristas apuntan a nodos existentes", () => {
    const g = buildGraph({ likes, recs: [] });
    const ids = new Set(g.nodes.map((n) => n.id));
    for (const e of g.edges) {
      expect(ids.has(e.source) && ids.has(e.target)).toBe(true);
    }
  });

  it("respeta maxTags", () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ item: item(String(i), `Obra ${i}`, [`tag${i}`]), rating: 4 }));
    const g = buildGraph({ likes: many, recs: [] }, { maxTags: 5 });
    // 5 elegidos + "sin agrupar" (para los que quedaron afuera, porque con 15+ obras se exige 2+ apariciones)
    expect(g.nodes.filter((n) => n.kind === "tag").length).toBeLessThanOrEqual(6);
  });
});

describe("isNodeVisible", () => {
  const all = new Set<ItemType>(["pelicula", "serie", "anime", "musica", "libro"]);
  it("los clusters se ven siempre", () => {
    expect(isNodeVisible({ kind: "tag", clusters: ["a"] }, new Set(), all, false)).toBe(true);
  });
  it("una obra se ve solo si su cluster está abierto", () => {
    const n = { kind: "like" as const, clusters: ["a"], itemType: "libro" as const };
    expect(isNodeVisible(n, new Set(), all, false)).toBe(false);
    expect(isNodeVisible(n, new Set(["a"]), all, false)).toBe(true);
  });
  it("el filtro por tipo gana incluso con todo abierto", () => {
    const n = { kind: "like" as const, clusters: ["a"], itemType: "libro" as const };
    expect(isNodeVisible(n, new Set(["a"]), new Set(["pelicula"]), true)).toBe(false);
  });
});

describe("tags: prompt y parseo", () => {
  it("numera las obras e incluye los rasgos existentes", () => {
    const p = buildTagPrompt(
      [{ id: "1", title: "Her", subtitle: null, year: 2013, type: "pelicula" }],
      ["soledad", "melancolía"],
    );
    expect(p).toContain("Rasgos existentes: soledad, melancolía");
    expect(p).toContain("1. Her (2013) [Película]");
  });

  it("parsea líneas '1: a, b, c' tolerando formatos parecidos y basura", () => {
    const m = parseTagLines("Acá van:\n1: Soledad, Ciencia ficción íntima, soledad\n2) humor absurdo; road movie\nnada\n3:");
    expect(m.get(1)).toEqual(["soledad", "ciencia ficción íntima"]);
    expect(m.get(2)).toEqual(["humor absurdo", "road movie"]);
    expect(m.has(3)).toBe(false);
  });
});
