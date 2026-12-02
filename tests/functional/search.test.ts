import { beforeEach, describe, expect, it, vi } from "vitest";
import { searchItems } from "@/lib/search";

// Simula las APIs externas con respuestas con la forma real de cada una.
function stubFetch(handler: (url: string, init?: RequestInit) => unknown, status = 200) {
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    const body = handler(url, init);
    return new Response(JSON.stringify(body), { status });
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

describe("searchItems contra APIs simuladas", () => {
  beforeEach(() => {
    vi.stubEnv("TMDB_API_KEY", "abc123");
  });

  it("películas (TMDB): normaliza título, original, año y póster", async () => {
    const fetch = stubFetch(() => ({
      results: [
        { id: 313369, title: "La ciudad de las estrellas", original_title: "La La Land", release_date: "2016-11-29", poster_path: "/p.jpg" },
      ],
    }));
    const [r] = await searchItems("pelicula", "la la land");
    expect(r).toEqual({
      type: "pelicula",
      title: "La ciudad de las estrellas",
      subtitle: "La La Land",
      year: 2016,
      image_url: "https://image.tmdb.org/t/p/w185/p.jpg",
      source: "tmdb",
      external_id: "movie:313369",
    });
    expect(fetch.mock.calls[0][0]).toContain("api_key=abc123");
  });

  it("TMDB acepta también el Read Access Token (Bearer) en vez de la API key", async () => {
    vi.stubEnv("TMDB_API_KEY", "eyJhbGciOiJIUzI1NiJ9.token");
    const fetch = stubFetch(() => ({ results: [] }));
    await searchItems("serie", "dark");
    const [url, init] = fetch.mock.calls[0];
    expect(url).not.toContain("api_key=");
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer eyJhbGciOiJIUzI1NiJ9.token");
  });

  it("sin TMDB_API_KEY no rompe: devuelve [] sin llamar a la API", async () => {
    vi.stubEnv("TMDB_API_KEY", "");
    const fetch = stubFetch(() => ({ results: [] }));
    expect(await searchItems("pelicula", "her")).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("anime (AniList): usa el título en inglés y deja el romaji de subtítulo", async () => {
    stubFetch(() => ({
      data: {
        Page: {
          media: [
            { id: 30, title: { romaji: "Shinseiki Evangelion", english: "Neon Genesis Evangelion" }, seasonYear: 1995, format: "TV", coverImage: { medium: "c.jpg" } },
          ],
        },
      },
    }));
    const [r] = await searchItems("anime", "evangelion");
    expect(r).toMatchObject({ title: "Neon Genesis Evangelion", subtitle: "Shinseiki Evangelion", year: 1995, external_id: "30" });
  });

  it("libros (Open Library): autor, año y tapa", async () => {
    stubFetch(() => ({ docs: [{ key: "/works/OL1W", title: "Dune", author_name: ["Frank Herbert"], first_publish_year: 1965, cover_i: 99 }] }));
    const [r] = await searchItems("libro", "dune");
    expect(r).toMatchObject({
      title: "Dune",
      subtitle: "Frank Herbert",
      year: 1965,
      image_url: "https://covers.openlibrary.org/b/id/99-M.jpg",
      external_id: "/works/OL1W",
    });
  });

  it("música (Deezer): mezcla álbumes y canciones diferenciados", async () => {
    stubFetch((url) =>
      url.includes("/search/album")
        ? { data: [{ id: 1, title: "OK Computer", artist: { name: "Radiohead" }, cover_medium: "a.jpg" }] }
        : { data: [{ id: 2, title: "Karma Police", artist: { name: "Radiohead" }, album: { cover_medium: "b.jpg" } }] },
    );
    const res = await searchItems("musica", "radiohead");
    expect(res.map((r) => [r.title, r.subtitle, r.external_id])).toEqual([
      ["OK Computer", "Álbum · Radiohead", "album:1"],
      ["Karma Police", "Canción · Radiohead", "track:2"],
    ]);
  });

  it("si la API falla (401) devuelve [] y lo deja logueado", async () => {
    stubFetch(() => ({ status_message: "Invalid API key" }), 401);
    expect(await searchItems("pelicula", "her")).toEqual([]);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("401"));
  });

  it("no busca con menos de 2 caracteres", async () => {
    const fetch = stubFetch(() => ({}));
    expect(await searchItems("anime", "a")).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });
});
