// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

// Las server actions se reemplazan por mocks: acá se prueba la interfaz.
const actions = vi.hoisted(() => ({
  addItem: vi.fn(async () => {}),
  recFeedback: vi.fn(async () => {}),
  setRating: vi.fn(async () => {}),
  removeItem: vi.fn(async () => {}),
  requestRecommendations: vi.fn(async () => ({ added: 3 }) as { added?: number; error?: string }),
  importBatch: vi.fn(async () => ({ imported: 0, notFound: [] as string[] })),
  ensureTags: vi.fn(),
}));
vi.mock("@/app/actions", () => actions);

import { SearchAdd } from "@/components/SearchAdd";
import { RecCard } from "@/components/RecCard";
import { RecButton } from "@/components/RecButton";
import { ImportPanel } from "@/components/ImportPanel";
import { Stars } from "@/components/Stars";
import type { Item } from "@/lib/types";

beforeEach(() => {
  Object.values(actions).forEach((fn) => fn.mockClear());
});

const her: Item = {
  id: "item-1",
  type: "pelicula",
  title: "Her",
  subtitle: null,
  year: 2013,
  image_url: null,
  source: "tmdb",
  external_id: "movie:1",
};

describe("Stars", () => {
  it("devuelve el puntaje tocado", async () => {
    const onChange = vi.fn();
    render(<Stars value={2} onChange={onChange} />);
    await userEvent.click(screen.getByLabelText("4 de 5"));
    expect(onChange).toHaveBeenCalledWith(4);
  });
});

describe("SearchAdd", () => {
  it("busca con autocompletar, elegís un resultado, lo puntuás y se guarda", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
      new Response(JSON.stringify({ results: [{ ...her, id: undefined }] }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(<SearchAdd />);

    await user.type(screen.getByPlaceholderText(/buscá película/i), "her");
    const result = await screen.findByRole("button", { name: /Her/ }, { timeout: 2000 });
    expect(fetchMock.mock.calls.at(-1)?.[0]).toBe("/api/search?type=pelicula&q=her");

    await user.click(result);
    expect(screen.getByText("¿Cuánto te gustó?")).toBeInTheDocument();
    await user.click(screen.getByLabelText("5 de 5"));

    await waitFor(() => expect(actions.addItem).toHaveBeenCalled());
    expect(actions.addItem).toHaveBeenCalledWith(expect.objectContaining({ title: "Her" }), 5, "gusta");
    expect(await screen.findByText(/Her agregado a tus gustos/)).toBeInTheDocument();
  });

  it("cambiar de tipo busca en esa categoría", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({ results: [] })));
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(<SearchAdd />);
    await user.click(screen.getByRole("button", { name: "Anime" }));
    await user.type(screen.getByPlaceholderText(/buscá anime/i), "eva");
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/search?type=anime&q=eva", expect.anything()), {
      timeout: 2000,
    });
  });

  it("'No lo vi' lo manda a pendientes sin puntaje", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ results: [her] }))));
    const user = userEvent.setup();
    render(<SearchAdd />);
    await user.type(screen.getByPlaceholderText(/buscá película/i), "her");
    await user.click(await screen.findByRole("button", { name: /Her/ }, { timeout: 2000 }));
    await user.click(screen.getByText(/No lo vi, a pendientes/));
    await waitFor(() =>
      expect(actions.addItem).toHaveBeenCalledWith(expect.objectContaining({ title: "Her" }), null, "pendiente"),
    );
  });
});

describe("RecCard", () => {
  const path = [{ desde: "Evangelion", rasgo: "soledad y tecnología" }];

  it("muestra el porqué y el camino", () => {
    render(<RecCard id="r1" item={her} reason="Te va a romper el corazón" path={path} />);
    expect(screen.getByText("Te va a romper el corazón")).toBeInTheDocument();
    expect(screen.getByText("Evangelion")).toBeInTheDocument();
    expect(screen.getByText(/soledad y tecnología/)).toBeInTheDocument();
  });

  it.each([
    ["A pendientes", ["r1", "pendiente"]],
    ["No me interesa", ["r1", "no_interesa"]],
  ])("'%s' manda el feedback correcto", async (label, args) => {
    render(<RecCard id="r1" item={her} reason="x" path={null} />);
    await userEvent.click(screen.getByText(label));
    await waitFor(() => expect(actions.recFeedback).toHaveBeenCalledWith(...args));
  });

  it("puntuar con 'Ya lo vi' lo pasa a gustos con ese puntaje", async () => {
    render(<RecCard id="r1" item={her} reason="x" path={null} />);
    await userEvent.click(screen.getByLabelText("3 de 5"));
    await waitFor(() => expect(actions.recFeedback).toHaveBeenCalledWith("r1", "visto", 3));
  });
});

describe("RecButton", () => {
  it("muestra el error del servidor (p. ej. tope diario)", async () => {
    actions.requestRecommendations.mockResolvedValueOnce({ error: "Llegaste al tope de 3 pedidos por día." });
    render(<RecButton remaining={1} hasRecs={false} />);
    await userEvent.click(screen.getByRole("button", { name: "Recomendame algo" }));
    expect(await screen.findByText(/Llegaste al tope/)).toBeInTheDocument();
  });

  it("se deshabilita sin pedidos restantes", () => {
    render(<RecButton remaining={0} hasRecs />);
    expect(screen.getByRole("button", { name: "Dame más" })).toBeDisabled();
    expect(screen.getByText(/Sin pedidos por hoy/)).toBeInTheDocument();
  });
});

describe("ImportPanel", () => {
  const csv = (n: number) =>
    "Date,Name,Year,Letterboxd URI,Rating\n" +
    Array.from({ length: n }, (_, i) => `2024-01-01,Peli ${i},2000,x,4`).join("\n");

  it("lee el CSV en el navegador, importa de a 20 y muestra el resumen", async () => {
    const importFn = vi.fn(async (rows: unknown[]) => ({
      imported: rows.length - 1,
      notFound: ["No encontrada"],
    }));
    const user = userEvent.setup();
    render(<ImportPanel importFn={importFn as never} />);

    await user.click(screen.getByText(/Importar desde Letterboxd/));
    await user.upload(screen.getByLabelText("Archivo CSV"), new File([csv(45)], "ratings.csv", { type: "text/csv" }));

    expect(await screen.findByText(/Letterboxd: 45 obras \(45 con puntaje\)/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Importar" }));

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Listo: 45/45 procesadas, 42 importadas, 3 sin encontrar"));
    expect(importFn).toHaveBeenCalledTimes(3);
    expect(importFn.mock.calls.map((c) => c[0].length)).toEqual([20, 20, 5]);
  });

  it("rechaza archivos que no son de Letterboxd ni Goodreads", async () => {
    const user = userEvent.setup();
    render(<ImportPanel importFn={vi.fn() as never} />);
    await user.click(screen.getByText(/Importar desde Letterboxd/));
    await user.upload(screen.getByLabelText("Archivo CSV"), new File(["a,b\n1,2"], "otra.csv", { type: "text/csv" }));
    expect(await screen.findByText(/No reconozco ese archivo/)).toBeInTheDocument();
  });

  it("si un lote falla, sigue con el resto y lo cuenta como no encontrado", async () => {
    const importFn = vi
      .fn()
      .mockRejectedValueOnce(new Error("timeout"))
      .mockResolvedValueOnce({ imported: 5, notFound: [] });
    const user = userEvent.setup();
    render(<ImportPanel importFn={importFn as never} />);
    await user.click(screen.getByText(/Importar desde Letterboxd/));
    await user.upload(screen.getByLabelText("Archivo CSV"), new File([csv(25)], "ratings.csv", { type: "text/csv" }));
    await user.click(await screen.findByRole("button", { name: "Importar" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Listo: 25/25 procesadas, 5 importadas, 20 sin encontrar"));
  });
});
