import { describe, expect, it, vi } from "vitest";
import { buildProfileText, generateRecommendations, type LlmCall } from "@/lib/recommend";
import type { ItemType, SearchResult } from "@/lib/types";
import { createFakeSupabase } from "../helpers/fake-supabase";

// Flujo completo de "Recomendame algo" con Supabase en memoria, un LLM falso y búsqueda falsa.

const USER = "user-1";

const mkItem = (id: string, title: string, type: ItemType = "pelicula", tags: string[] | null = null) => ({
  id,
  title,
  type,
  subtitle: null,
  year: 2000,
  image_url: null,
  source: "tmdb",
  external_id: `seed:${id}`,
  tags,
});

function seed(nLikes = 6) {
  const items = Array.from({ length: nLikes }, (_, i) => mkItem(`i${i}`, `Gusto ${i}`));
  items.push(mkItem("cats", "Cats"));
  items.push(mkItem("seen", "Ya Vista"));
  const user_items = [
    ...items.slice(0, nLikes).map((it, i) => ({ user_id: USER, item_id: it.id, rating: i === 0 ? 5 : 4, status: "gusta" })),
    { user_id: USER, item_id: "cats", rating: 1, status: "gusta" },
    { user_id: USER, item_id: "seen", rating: null, status: "descartado" },
  ];
  return createFakeSupabase({ items, user_items, recommendations: [], rec_requests: [] });
}

const llmReturning = (recs: unknown[]): LlmCall =>
  vi.fn(async () => ({ text: JSON.stringify({ recomendaciones: recs }), stopReason: "end_turn", inputTokens: 1, outputTokens: 1 }));

/** Búsqueda falsa: encuentra cualquier título salvo los que empiezan con "Inventada". */
const fakeSearch = vi.fn(async (type: ItemType, q: string): Promise<SearchResult[]> => {
  if (q.startsWith("Inventada")) return [];
  const title = q.replace(/ Autor.*$/, "");
  return [{ type, title, subtitle: null, year: 2017, image_url: null, source: "fake", external_id: `${type}:${title}` }];
});

const rec = (titulo: string, extra: Record<string, unknown> = {}) => ({
  tipo: "pelicula",
  titulo,
  anio: 2017,
  autor: null,
  porque: `Porque sí: ${titulo}`,
  camino: [{ desde: "Gusto 0", rasgo: "rasgo" }],
  ...extra,
});

describe("generateRecommendations", () => {
  it("guarda las recomendaciones verificadas, con su camino, y registra el pedido", async () => {
    const { supabase, db } = seed();
    const llm = llmReturning([rec("Sing Street"), rec("Her", { tipo: "Película" })]);

    const res = await generateRecommendations(supabase, USER, { llm, search: fakeSearch });

    expect(res).toEqual({ added: 2 });
    expect(db.rec_requests).toHaveLength(1);
    const saved = db.recommendations.map((r) => db.items.find((i) => i.id === r.item_id)?.title);
    expect(saved).toEqual(["Sing Street", "Her"]);
    expect(db.recommendations[0]).toMatchObject({
      user_id: USER,
      reason: "Porque sí: Sing Street",
      path: [{ desde: "Gusto 0", rasgo: "rasgo" }],
    });
  });

  it("le manda al modelo un perfil resumido: top, lo que no le gustó y exclusiones", async () => {
    const { supabase } = seed();
    const llm = llmReturning([rec("Sing Street")]);
    await generateRecommendations(supabase, USER, { llm, search: fakeSearch });

    const profile = (llm as ReturnType<typeof vi.fn>).mock.calls[0][1] as string;
    expect(profile).toContain("Gusto 0 (2000) [Película]: 5");
    expect(profile).toMatch(/NO le gustó:\n- Cats/);
    expect(profile).toContain("no recomendar): Ya Vista");
  });

  it("descarta lo que el modelo inventó (no aparece en la API)", async () => {
    const { supabase, db } = seed();
    const res = await generateRecommendations(supabase, USER, {
      llm: llmReturning([rec("Inventada 1"), rec("Real")]),
      search: fakeSearch,
    });
    expect(res.added).toBe(1);
    expect(db.recommendations).toHaveLength(1);
  });

  it("no vuelve a recomendar lo que ya tenés ni lo ya recomendado", async () => {
    const { supabase, db } = seed();
    // "Gusto 1" ya está en tus gustos (mismo external_id que devuelve la búsqueda falsa).
    db.items.find((i) => i.id === "i1")!.external_id = "pelicula:Gusto 1";
    db.items.find((i) => i.id === "i1")!.source = "fake";

    await generateRecommendations(supabase, USER, { llm: llmReturning([rec("Nueva")]), search: fakeSearch });
    const res = await generateRecommendations(supabase, USER, {
      llm: llmReturning([rec("Nueva"), rec("Gusto 1")]),
      search: fakeSearch,
    });
    expect(res.error).toMatch(/nada nuevo/);
    expect(db.recommendations).toHaveLength(1);
  });

  it("guarda los rasgos de la recomendación como tags de la obra", async () => {
    const { supabase, db } = seed();
    await generateRecommendations(supabase, USER, {
      llm: llmReturning([rec("Her", { rasgos: ["Soledad", "ciencia ficción íntima"] })]),
      search: fakeSearch,
    });
    expect(db.items.find((i) => i.title === "Her")?.tags).toEqual(["soledad", "ciencia ficción íntima"]);
  });

  it("rescata recomendaciones aunque el JSON venga roto", async () => {
    const { supabase, db } = seed();
    const text = `{"recomendaciones":[${JSON.stringify(rec("Sana"))},{"tipo":"libro","titulo":"Rota",},${JSON.stringify(rec("Otra"))}`;
    const llm: LlmCall = async () => ({ text, stopReason: "max_tokens", inputTokens: 1, outputTokens: 1 });
    const res = await generateRecommendations(supabase, USER, { llm, search: fakeSearch });
    expect(res.added).toBe(2);
    expect(db.recommendations).toHaveLength(2);
  });

  it("pide al menos 5 gustos antes de gastar tokens", async () => {
    const { supabase, db } = seed(3);
    const llm = llmReturning([]);
    const res = await generateRecommendations(supabase, USER, { llm, search: fakeSearch });
    expect(res.error).toMatch(/al menos 5/);
    expect(llm).not.toHaveBeenCalled();
    expect(db.rec_requests).toHaveLength(0);
  });

  it("respeta el tope diario sin llamar al modelo", async () => {
    vi.stubEnv("DAILY_REC_LIMIT", "2");
    const { supabase, db } = seed();
    db.rec_requests.push(
      { id: "a", user_id: USER, created_at: new Date().toISOString() },
      { id: "b", user_id: USER, created_at: new Date().toISOString() },
    );
    const llm = llmReturning([rec("X")]);
    const res = await generateRecommendations(supabase, USER, { llm, search: fakeSearch });
    expect(res.error).toMatch(/tope de 2/);
    expect(llm).not.toHaveBeenCalled();
  });

  it("los pedidos de hace más de 24 h no cuentan para el tope", async () => {
    vi.stubEnv("DAILY_REC_LIMIT", "1");
    const { supabase, db } = seed();
    db.rec_requests.push({ id: "old", user_id: USER, created_at: new Date(Date.now() - 25 * 3600e3).toISOString() });
    const res = await generateRecommendations(supabase, USER, { llm: llmReturning([rec("X")]), search: fakeSearch });
    expect(res.added).toBe(1);
  });

  it("si el modelo falla devuelve un error amable y el pedido igual cuenta", async () => {
    const { supabase, db } = seed();
    const llm: LlmCall = async () => {
      throw new Error("500");
    };
    const res = await generateRecommendations(supabase, USER, { llm, search: fakeSearch });
    expect(res.error).toMatch(/no respondió/);
    expect(db.rec_requests).toHaveLength(1);
  });
});

describe("buildProfileText", () => {
  it("corta la lista larga: como mucho 30 favoritos", () => {
    const rows = Array.from({ length: 50 }, (_, i) => ({
      rating: 5,
      status: "gusta",
      items: { title: `Obra ${i}`, subtitle: null, year: null, type: "libro" as const, tags: ["épico"] },
    }));
    const text = buildProfileText(rows, []);
    expect(text.match(/^- Obra/gm)).toHaveLength(30);
    expect(text).toContain("Rasgos frecuentes en sus gustos: épico");
  });
});
