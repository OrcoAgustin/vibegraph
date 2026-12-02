import { describe, expect, it } from "vitest";
import { extractObjects, normalizeTag, parseRecs, toType } from "@/lib/recs-parse";

const rec = (titulo: string, extra = "") =>
  `{"tipo":"pelicula","titulo":"${titulo}","anio":2017,"autor":null,"porque":"x","camino":[{"desde":"A","rasgo":"b"}]${extra}}`;

describe("toType", () => {
  it.each([
    ["pelicula", "pelicula"],
    ["Película", "pelicula"],
    ["movie", "pelicula"],
    ["Música", "musica"],
    ["album", "musica"],
    ["SERIE", "serie"],
    ["book", "libro"],
    ["anime", "anime"],
  ])("%s → %s", (raw, expected) => {
    expect(toType(raw)).toBe(expected);
  });

  it("devuelve null para tipos desconocidos o no-string", () => {
    expect(toType("videojuego")).toBeNull();
    expect(toType(3)).toBeNull();
  });
});

describe("normalizeTag", () => {
  it("pasa a minúscula y limpia comillas y bullets", () => {
    expect(normalizeTag("  - «Ciencia Ficción»  ")).toBe("ciencia ficción");
  });
  it("descarta vacíos y demasiado largos", () => {
    expect(normalizeTag(" ")).toBeNull();
    expect(normalizeTag("x".repeat(60))).toBeNull();
  });
});

describe("parseRecs", () => {
  it("lee JSON válido", () => {
    const { recs, rescued } = parseRecs(`{"recomendaciones":[${rec("Sing Street")},${rec("Her")}]}`);
    expect(rescued).toBe(false);
    expect(recs.map((r) => r.titulo)).toEqual(["Sing Street", "Her"]);
    expect(recs[0].camino).toEqual([{ desde: "A", rasgo: "b" }]);
  });

  it("tolera bloques ```json y texto alrededor", () => {
    const { recs } = parseRecs("Acá van:\n```json\n" + `{"recomendaciones":[${rec("Her")}]}` + "\n```");
    expect(recs).toHaveLength(1);
  });

  it("normaliza tipos con tilde", () => {
    const { recs } = parseRecs(`{"recomendaciones":[{"tipo":"Película","titulo":"Her","porque":"x"}]}`);
    expect(recs[0].tipo).toBe("pelicula");
  });

  it("rescata las recomendaciones sanas si una viene rota", () => {
    const broken = `{"tipo":"libro","titulo":"Rota","porque":"x",}`;
    const { recs, rescued } = parseRecs(`{"recomendaciones":[${rec("A1")},${broken},${rec("A2")}]}`);
    expect(rescued).toBe(true);
    expect(recs.map((r) => r.titulo)).toEqual(["A1", "A2"]);
  });

  it("rescata lo completo si la respuesta se cortó a la mitad", () => {
    const { recs } = parseRecs(`{"recomendaciones":[${rec("Completa")},{"tipo":"anime","titulo":"Space Bro`);
    expect(recs.map((r) => r.titulo)).toEqual(["Completa"]);
  });

  it("lee los rasgos y los normaliza", () => {
    const { recs } = parseRecs(`{"recomendaciones":[${rec("Her", ',"rasgos":["Soledad","Ciencia ficción íntima",""]')}]}`);
    expect(recs[0].rasgos).toEqual(["soledad", "ciencia ficción íntima"]);
  });

  it("descarta recomendaciones sin título o con tipo inválido", () => {
    const { recs } = parseRecs(
      `{"recomendaciones":[{"tipo":"videojuego","titulo":"Zelda","porque":"x"},{"tipo":"libro","porque":"x"}]}`,
    );
    expect(recs).toEqual([]);
  });
});

describe("extractObjects", () => {
  it("respeta llaves y comillas escapadas dentro de strings", () => {
    const text = `{"recomendaciones":[{"titulo":"dice \\"hola\\" {y} [z]"},{"titulo":"B"}]}`;
    expect(extractObjects(text).map((o) => o.titulo)).toEqual(['dice "hola" {y} [z]', "B"]);
  });
  it("devuelve [] si no hay array", () => {
    expect(extractObjects("nada que ver")).toEqual([]);
  });
});
