import { describe, expect, it } from "vitest";
import { norm, sameTitle } from "@/lib/text";
import { cleanTitleForSearch, pickBestMatch } from "@/lib/match";
import type { SearchResult } from "@/lib/types";

const r = (over: Partial<SearchResult>): SearchResult => ({
  type: "pelicula",
  title: "X",
  subtitle: null,
  year: null,
  image_url: null,
  source: "tmdb",
  external_id: `movie:${Math.random()}`,
  ...over,
});

describe("norm", () => {
  it("saca tildes, mayúsculas y signos", () => {
    expect(norm("¡Película  Única!")).toBe("pelicula unica");
    expect(norm("Música")).toBe("musica");
  });
});

describe("sameTitle", () => {
  it("matchea títulos iguales sin importar tildes ni mayúsculas", () => {
    expect(sameTitle("Amélie", "amelie")).toBe(true);
  });
  it("matchea el título alternativo entre paréntesis", () => {
    expect(sameTitle("La ciudad de las estrellas (La La Land)", "La La Land")).toBe(true);
  });
  it("no matchea por palabras cortas sueltas", () => {
    expect(sameTitle("It", "Twin Peaks: It is happening")).toBe(false);
    expect(sameTitle("Dune", "Interstellar")).toBe(false);
  });
});

describe("pickBestMatch", () => {
  it("prefiere el resultado con el año correcto", () => {
    const results = [
      r({ title: "Dune", year: 1984, external_id: "movie:1" }),
      r({ title: "Dune", year: 2021, external_id: "movie:2" }),
    ];
    expect(pickBestMatch(results, { title: "Dune", year: 2021 })?.external_id).toBe("movie:2");
  });

  it("tolera un año de diferencia (estrenos en distintos países)", () => {
    const results = [r({ title: "Parasite", year: 2020 })];
    expect(pickBestMatch(results, { title: "Parasite", year: 2019 })).not.toBeNull();
  });

  it("matchea por título original guardado en subtitle", () => {
    const results = [r({ title: "El viaje de Chihiro", subtitle: "Spirited Away", year: 2001 })];
    expect(pickBestMatch(results, { title: "Spirited Away", year: 2001 })?.title).toBe("El viaje de Chihiro");
  });

  it("devuelve null si ningún título coincide (mejor descartar que cargar algo equivocado)", () => {
    const results = [r({ title: "Blade Runner", year: 1982 })];
    expect(pickBestMatch(results, { title: "Ghost in the Shell", year: 1995 })).toBeNull();
  });

  it("en música prefiere el álbum antes que la canción", () => {
    const results = [
      r({ type: "musica", title: "Kid A", subtitle: "Canción · Radiohead", source: "deezer", external_id: "track:1" }),
      r({ type: "musica", title: "Kid A", subtitle: "Álbum · Radiohead", source: "deezer", external_id: "album:1" }),
    ];
    expect(pickBestMatch(results, { title: "Kid A", author: "Radiohead" })?.external_id).toBe("album:1");
  });

  it("usa el autor para desempatar libros con el mismo título", () => {
    const results = [
      r({ type: "libro", title: "Foundation", subtitle: "Otro Autor", external_id: "/works/1" }),
      r({ type: "libro", title: "Foundation", subtitle: "Isaac Asimov", external_id: "/works/2" }),
    ];
    expect(pickBestMatch(results, { title: "Foundation", author: "Isaac Asimov" })?.external_id).toBe("/works/2");
  });
});

describe("cleanTitleForSearch", () => {
  it("saca la serie de Goodreads", () => {
    expect(cleanTitleForSearch("Dune (Dune, #1)")).toBe("Dune");
    expect(cleanTitleForSearch("The Way of Kings (The Stormlight Archive, #1)")).toBe("The Way of Kings");
  });
  it("deja intactos los paréntesis que no son de serie", () => {
    expect(cleanTitleForSearch("Rayuela (edición conmemorativa)")).toBe("Rayuela (edición conmemorativa)");
  });
});
