import { describe, expect, it, vi } from "vitest";
import { resetEmptyTags, tagUntaggedItems, TAG_BATCH } from "@/lib/tags";
import { importRows } from "@/lib/import-rows";
import type { LlmCall } from "@/lib/recommend";
import type { ImportRow } from "@/lib/importers";
import type { ItemType, SearchResult } from "@/lib/types";
import { createFakeSupabase } from "../helpers/fake-supabase";

const USER = "u1";

const mkItem = (id: string, title: string, tags: string[] | null = null) => ({
  id,
  title,
  type: "pelicula",
  subtitle: null,
  year: 2000,
  image_url: null,
  source: "seed",
  external_id: id,
  tags,
});

describe("tagUntaggedItems", () => {
  it("taggea en un solo pedido las obras sin rasgos y no toca las que ya tienen", async () => {
    const { supabase, db } = createFakeSupabase({
      items: [mkItem("a", "Her"), mkItem("b", "Dune", ["épico"]), mkItem("c", "Amélie")],
      user_items: ["a", "b", "c"].map((id) => ({ user_id: USER, item_id: id, status: "gusta", rating: 5 })),
    });
    const llm = vi.fn<LlmCall>(async () => ({
      text: "1: soledad, ciencia ficción íntima\n2: ternura, París",
      stopReason: "end_turn",
      inputTokens: 1,
      outputTokens: 1,
    }));

    const res = await tagUntaggedItems(supabase, USER, { llm });

    expect(res).toEqual({ tagged: 2, remaining: 0 });
    expect(llm).toHaveBeenCalledTimes(1);
    const prompt = llm.mock.calls[0][1];
    expect(prompt).toContain("Rasgos existentes: épico");
    expect(prompt).toContain("1. Her");
    expect(prompt).not.toContain("Dune");
    expect(db.items.find((i) => i.id === "a")?.tags).toEqual(["soledad", "ciencia ficción íntima"]);
    expect(db.items.find((i) => i.id === "b")?.tags).toEqual(["épico"]);
  });

  it("si el modelo saltea una obra le pone [] para no reintentarla para siempre", async () => {
    const { supabase, db } = createFakeSupabase({
      items: [mkItem("a", "Her"), mkItem("c", "Amélie")],
      user_items: ["a", "c"].map((id) => ({ user_id: USER, item_id: id, status: "gusta", rating: 5 })),
    });
    const llm: LlmCall = async () => ({ text: "1: soledad", stopReason: "end_turn", inputTokens: 1, outputTokens: 1 });
    await tagUntaggedItems(supabase, USER, { llm });
    expect(db.items.find((i) => i.id === "c")?.tags).toEqual([]);
  });

  it("procesa de a lotes y avisa cuántas quedan", async () => {
    const n = TAG_BATCH + 5;
    const items = Array.from({ length: n }, (_, i) => mkItem(`x${i}`, `Obra ${i}`));
    const { supabase } = createFakeSupabase({
      items,
      user_items: items.map((it) => ({ user_id: USER, item_id: it.id, status: "gusta", rating: 4 })),
    });
    const llm: LlmCall = async (_s, user) => ({
      text: user.split("\n").filter((l) => /^\d+\./.test(l)).map((_, i) => `${i + 1}: rasgo`).join("\n"),
      stopReason: "end_turn",
      inputTokens: 1,
      outputTokens: 1,
    });
    expect(await tagUntaggedItems(supabase, USER, { llm })).toEqual({ tagged: TAG_BATCH, remaining: 5 });
    expect(await tagUntaggedItems(supabase, USER, { llm })).toEqual({ tagged: 5, remaining: 0 });
  });

  it("no llama al modelo si no hay nada para taggear", async () => {
    const { supabase } = createFakeSupabase({ items: [], user_items: [] });
    const llm = vi.fn<LlmCall>();
    expect(await tagUntaggedItems(supabase, USER, { llm })).toEqual({ tagged: 0, remaining: 0 });
    expect(llm).not.toHaveBeenCalled();
  });

  it("entiende respuestas con markdown (**1.**, viñetas)", async () => {
    const { supabase, db } = createFakeSupabase({
      items: [mkItem("a", "Her"), mkItem("b", "Dune")],
      user_items: ["a", "b"].map((id) => ({ user_id: USER, item_id: id, status: "gusta", rating: 5 })),
    });
    const llm: LlmCall = async () => ({ text: "**1.** soledad, romance\n- **2:** épico", stopReason: "end_turn", inputTokens: 1, outputTokens: 1 });
    expect(await tagUntaggedItems(supabase, USER, { llm })).toEqual({ tagged: 2, remaining: 0 });
    expect(db.items.find((i) => i.id === "b")?.tags).toEqual(["épico"]);
  });

  it("si la respuesta es ilegible no marca nada como [] y avisa", async () => {
    const { supabase, db } = createFakeSupabase({
      items: [mkItem("a", "Her")],
      user_items: [{ user_id: USER, item_id: "a", status: "gusta", rating: 5 }],
    });
    const llm: LlmCall = async () => ({ text: "Lo siento, no puedo.", stopReason: "end_turn", inputTokens: 1, outputTokens: 1 });
    const res = await tagUntaggedItems(supabase, USER, { llm });
    expect(res.error).toMatch(/formato/);
    expect(db.items.find((i) => i.id === "a")?.tags).toBeNull();
  });

  it("si la base no deja guardar (permisos), avisa en vez de dar por hecho", async () => {
    const { supabase } = createFakeSupabase({
      items: [mkItem("a", "Her")],
      user_items: [{ user_id: USER, item_id: "a", status: "gusta", rating: 5 }],
    });
    // Simula RLS: el update no falla pero no cambia ninguna fila.
    const real = supabase.from.bind(supabase);
    const blocked = {
      ...supabase,
      from: (t: string) => {
        const q = real(t);
        if (t !== "items") return q;
        const update = q.update.bind(q);
        q.update = (p: Record<string, unknown>) => update(p).eq("id", "__ninguna__");
        return q;
      },
    } as typeof supabase;
    const llm: LlmCall = async () => ({ text: "1: soledad", stopReason: "end_turn", inputTokens: 1, outputTokens: 1 });
    const res = await tagUntaggedItems(blocked, USER, { llm });
    expect(res.error).toMatch(/etapa2/);
    expect(res.remaining).toBe(1);
  });

  it("resetEmptyTags vuelve a poner en cola las obras tuyas que quedaron con []", async () => {
    const { supabase, db } = createFakeSupabase({
      items: [mkItem("a", "Her", []), mkItem("b", "Dune", ["épico"]), mkItem("c", "Ajena", [])],
      user_items: ["a", "b"].map((id) => ({ user_id: USER, item_id: id, status: "gusta", rating: 5 })),
    });
    expect(await resetEmptyTags(supabase, USER)).toBe(1);
    expect(db.items.find((i) => i.id === "a")?.tags).toBeNull();
    expect(db.items.find((i) => i.id === "b")?.tags).toEqual(["épico"]);
    expect(db.items.find((i) => i.id === "c")?.tags).toEqual([]);
  });
});

describe("importRows", () => {
  const search = vi.fn(async (type: ItemType, q: string): Promise<SearchResult[]> => {
    if (q.includes("Inexistente")) return [];
    const title = q.replace(/ Frank Herbert$/, "");
    return [{ type, title, subtitle: type === "libro" ? "Frank Herbert" : null, year: 1965, image_url: null, source: "fake", external_id: `${type}:${title}` }];
  });

  const row = (over: Partial<ImportRow>): ImportRow => ({
    type: "pelicula",
    title: "Her",
    year: null,
    author: null,
    rating: 4,
    status: "gusta",
    ...over,
  });

  it("importa, busca sin el '(Serie, #1)' de Goodreads y reporta lo no encontrado", async () => {
    const { supabase, db } = createFakeSupabase({ items: [], user_items: [] });
    const res = await importRows(
      supabase,
      USER,
      [
        row({ type: "libro", title: "Dune (Dune, #1)", author: "Frank Herbert", year: 1965, rating: 5 }),
        row({ title: "Inexistente" }),
        row({ title: "Perfect Days", rating: null, status: "pendiente" }),
      ],
      { search },
    );
    expect(res).toEqual({ imported: 2, notFound: ["Inexistente"] });
    expect(db.items.map((i) => i.title).sort()).toEqual(["Dune", "Perfect Days"]);
    expect(db.user_items).toContainEqual(expect.objectContaining({ rating: 5, status: "gusta" }));
    expect(db.user_items).toContainEqual(expect.objectContaining({ rating: null, status: "pendiente" }));
  });

  it("no pisa lo que ya cargaste a mano", async () => {
    const { supabase, db } = createFakeSupabase({
      items: [{ ...mkItem("her", "Her"), source: "fake", external_id: "pelicula:Her" }],
      user_items: [{ user_id: USER, item_id: "her", rating: 5, status: "gusta" }],
    });
    await importRows(supabase, USER, [row({ title: "Her", rating: 2 })], { search });
    expect(db.user_items).toEqual([expect.objectContaining({ item_id: "her", rating: 5 })]);
  });

  it("ignora filas inválidas y procesa como mucho 20 por llamada", async () => {
    const { supabase } = createFakeSupabase({ items: [], user_items: [] });
    const many = Array.from({ length: 30 }, (_, i) => row({ title: `Peli ${i}` }));
    const bad = [row({ rating: 9 }), row({ title: "" }), row({ type: "videojuego" as ItemType })];
    const res = await importRows(supabase, USER, [...bad, ...many], { search });
    expect(res.imported).toBe(17); // 20 por lote, menos las 3 inválidas del principio
  });
});
