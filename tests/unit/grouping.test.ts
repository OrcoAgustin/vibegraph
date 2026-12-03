import { describe, expect, it } from "vitest";
import { buildGraph, groupLeftovers, looseTag, stem, type GraphItem } from "@/lib/graph";
import { discLayout, discRings, tagNodeId } from "@/lib/disc";
import type { ItemType } from "@/lib/types";

const item = (id: string, title: string, tags: string[] | null, type: ItemType = "pelicula"): GraphItem => ({
  id,
  title,
  type,
  image_url: null,
  tags,
});
const tagsOf = (g: ReturnType<typeof buildGraph>) => g.nodes.filter((n) => n.kind === "tag").map((n) => n.label);
const clustersOf = (g: ReturnType<typeof buildGraph>, title: string) => g.nodes.find((n) => n.label === title)!.clusters;

describe("stem", () => {
  it("junta plural y género, y descarta palabras vacías", () => {
    expect(stem("melancólicas")).toBe(stem("melancólico"));
    expect(stem("de")).toBeNull();
    expect(stem("80s")).toBeNull();
  });
});

describe("groupLeftovers (lo que no entra en ningún rasgo)", () => {
  it("agrupa por palabras compartidas y nombra el grupo con la forma más común", () => {
    const out = groupLeftovers(
      [
        { i: 0, tags: ["ciencia ficción dura"], type: "libro" },
        { i: 1, tags: ["ciencia ficción melancólica"], type: "pelicula" },
        { i: 2, tags: ["ciencia ficción optimista"], type: "libro" },
        { i: 3, tags: ["cocina"], type: "pelicula" },
      ],
      [],
    );
    expect(out.get(0)).toEqual(["ciencia ficción"]);
    expect(out.get(1)).toEqual(["ciencia ficción"]);
    expect(out.get(2)).toEqual(["ciencia ficción"]);
    expect(out.get(3)).toEqual([looseTag("pelicula")]);
  });

  it("un rasgo suelto que contiene un cluster existente se suma a ese cluster, aunque esté solo", () => {
    const out = groupLeftovers([{ i: 0, tags: ["jazz cool"], type: "musica" }], ["jazz", "neo noir"]);
    expect(out.get(0)).toEqual(["jazz"]);
  });

  it("lo que no comparte nada queda agrupado por tipo", () => {
    const out = groupLeftovers(
      [
        { i: 0, tags: [], type: "musica" },
        { i: 1, tags: ["algo único"], type: "musica" },
        { i: 2, tags: ["otra cosa"], type: "libro" },
      ],
      [],
    );
    expect(out.get(0)).toEqual([looseTag("musica")]);
    expect(out.get(1)).toEqual([looseTag("musica")]);
    expect(out.get(2)).toEqual([looseTag("libro")]);
  });
});

describe("buildGraph ya no tira todo a 'sin agrupar'", () => {
  // 16 obras (con 15+ se exige que un rasgo aparezca 2 veces): rasgos fragmentados como los del LLM.
  const likes = [
    ["Dune", ["ciencia ficción épica", "desierto"], "libro"],
    ["Arrival", ["ciencia ficción contemplativa", "lenguaje"], "pelicula"],
    ["Blade Runner 2049", ["ciencia ficción melancólica", "neo noir"], "pelicula"],
    ["Her", ["romance melancólico", "soledad urbana"], "pelicula"],
    ["Eterno resplandor", ["romance melancólico", "memoria"], "pelicula"],
    ["Antes de amanecer", ["romance conversacional"], "pelicula"],
    ["Time Out", ["jazz cool"], "musica"],
    ["Kind of Blue", ["jazz modal"], "musica"],
    ["Whiplash", ["jazz", "obsesión"], "pelicula"],
    ["La La Land", ["jazz", "sueños"], "pelicula"],
    ["Cowboy Bebop", ["neo noir", "espacio"], "anime"],
    ["Currents", ["psicodelia"], "musica"],
    ["Piranesi", ["laberintos"], "libro"],
    ["Amélie", ["parís"], "pelicula"],
    ["Sin rasgos 1", null, "pelicula"],
    ["Sin rasgos 2", [], "libro"],
  ] as const;
  const g = buildGraph({
    likes: likes.map(([t, tags, type], i) => ({ item: item(String(i), t, tags ? [...tags] : null, type), rating: 4 })),
    recs: [],
  });

  it("los rasgos exactos repetidos siguen siendo clusters", () => {
    expect(tagsOf(g)).toEqual(expect.arrayContaining(["romance melancólico", "jazz", "neo noir"]));
  });

  it("los parecidos se juntan por palabra y los que contienen un cluster existente se suman", () => {
    expect(tagsOf(g)).toContain("ciencia ficción");
    expect(clustersOf(g, "Dune")).toEqual(["ciencia ficción"]);
    expect(clustersOf(g, "Time Out")).toEqual(["jazz"]);
    expect(clustersOf(g, "Kind of Blue")).toEqual(["jazz"]);
  });

  it("los sueltos de verdad quedan por tipo, nunca en un único 'sin agrupar'", () => {
    expect(tagsOf(g)).not.toContain("sin agrupar");
    expect(clustersOf(g, "Sin rasgos 1")).toEqual([looseTag("pelicula")]);
    expect(clustersOf(g, "Piranesi")).toEqual([looseTag("libro")]);
  });

  it("todas las aristas apuntan a nodos existentes y el peso de cada cluster es su cantidad de obras", () => {
    const ids = new Set(g.nodes.map((n) => n.id));
    for (const e of g.edges) expect(ids.has(e.source) && ids.has(e.target)).toBe(true);
    const jazz = g.nodes.find((n) => n.id === "tag:jazz")!;
    expect(jazz.weight).toBe(g.edges.filter((e) => e.target === "tag:jazz").length);
  });
});

describe("discRings (el disco crece con lo que abrís)", () => {
  const many = buildGraph({
    likes: Array.from({ length: 40 }, (_, i) => ({ item: item(String(i), `Obra ${i}`, ["todo junto", `único ${i}`]), rating: 4 })),
    recs: [],
  });
  const id = tagNodeId("pelicula", "todo junto");
  const openTypes = new Set<ItemType>(["pelicula"]);

  it("cerrado es chico; abrir un rasgo con muchas obras agranda el anillo de obras", () => {
    const closed = discRings(discLayout(many));
    const opened = discRings(discLayout(many, { openTypes, open: new Set([id]) }));
    const all = discRings(discLayout(many, { openTypes, open: new Set([id]), showAll: new Set([id]) }));
    expect(closed.like).toBeLessThanOrEqual(opened.like);
    expect(all.like).toBeGreaterThan(opened.like);
  });

  it("los anillos van siempre de adentro hacia afuera", () => {
    const r = discRings(discLayout(many, { openTypes, open: new Set([id]), showAll: new Set([id]) }));
    expect(r.type).toBeLessThan(r.tag);
    expect(r.tag).toBeLessThan(r.like);
    expect(r.like).toBeLessThan(r.rec);
    expect(r.rec).toBeLessThan(r.edge);
  });
});
