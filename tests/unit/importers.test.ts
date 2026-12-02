import { describe, expect, it } from "vitest";
import {
  csvToObjects,
  detectSource,
  parseCsv,
  parseExport,
  parseGoodreads,
  parseLetterboxd,
  toRating,
} from "@/lib/importers";

const LETTERBOXD_RATINGS = `Date,Name,Year,Letterboxd URI,Rating
2024-01-03,La La Land,2016,https://boxd.it/a,4.5
2024-02-10,"Crouching Tiger, Hidden Dragon",2000,https://boxd.it/b,3
2024-03-01,Cats,2019,https://boxd.it/c,0.5
`;

const GOODREADS = `﻿Book Id,Title,Author,Author l-f,My Rating,Average Rating,Year Published,Original Publication Year,Exclusive Shelf
1,"Dune (Dune, #1)",Frank Herbert,"Herbert, Frank",5,4.27,2005,1965,read
2,Rayuela,Julio Cortázar,"Cortázar, Julio",0,4.1,1963,,read
3,"Project Hail Mary",Andy Weir,"Weir, Andy",0,4.5,2021,2021,to-read
4,Algo,Alguien,"Alguien",0,3.0,2020,,did-not-finish
`;

describe("parseCsv", () => {
  it("maneja comillas, comas internas, comillas escapadas y CRLF", () => {
    const rows = parseCsv('a,b\r\n"x, y","dijo ""hola"""\r\n');
    expect(rows).toEqual([
      ["a", "b"],
      ["x, y", 'dijo "hola"'],
    ]);
  });
  it("maneja saltos de línea dentro de un campo y sin salto final", () => {
    expect(parseCsv('a,b\n"linea1\nlinea2",z')).toEqual([
      ["a", "b"],
      ["linea1\nlinea2", "z"],
    ]);
  });
  it("ignora filas vacías y el BOM", () => {
    expect(csvToObjects("﻿Name,Year\n\nX,2000\n\n")).toEqual([{ Name: "X", Year: "2000" }]);
  });
});

describe("toRating", () => {
  it("redondea medias estrellas y acota 1..5", () => {
    expect(toRating("4.5")).toBe(5);
    expect(toRating("3")).toBe(3);
    expect(toRating("0.5")).toBe(1);
  });
  it("0, vacío o basura → sin puntaje", () => {
    expect(toRating("0")).toBeNull();
    expect(toRating("")).toBeNull();
    expect(toRating("abc")).toBeNull();
  });
});

describe("parseLetterboxd", () => {
  it("lee ratings.csv como vistas con puntaje", () => {
    const rows = parseLetterboxd(LETTERBOXD_RATINGS, "ratings.csv");
    expect(rows).toHaveLength(3);
    expect(rows[1]).toEqual({
      type: "pelicula",
      title: "Crouching Tiger, Hidden Dragon",
      year: 2000,
      author: null,
      rating: 3,
      status: "gusta",
    });
  });

  it("watchlist.csv va a pendientes sin puntaje", () => {
    const rows = parseLetterboxd("Date,Name,Year,Letterboxd URI\n2024-01-01,Perfect Days,2023,x\n", "watchlist.csv");
    expect(rows[0]).toMatchObject({ title: "Perfect Days", status: "pendiente", rating: null });
  });

  it("en diary.csv deduplica y se queda con un puntaje no vacío", () => {
    const diary = `Date,Name,Year,Letterboxd URI,Rating,Rewatch
2024-01-01,Her,2013,x,4,
2024-05-01,Her,2013,y,,Yes
`;
    const rows = parseLetterboxd(diary, "diary.csv");
    expect(rows).toHaveLength(1);
    expect(rows[0].rating).toBe(4);
  });
});

describe("parseGoodreads", () => {
  it("read → gusta, to-read → pendiente, otros estantes se ignoran", () => {
    const rows = parseGoodreads(GOODREADS);
    expect(rows.map((r) => [r.title, r.status, r.rating])).toEqual([
      ["Dune (Dune, #1)", "gusta", 5],
      ["Rayuela", "gusta", null],
      ["Project Hail Mary", "pendiente", null],
    ]);
  });
  it("usa el año de publicación original y el autor", () => {
    const [dune] = parseGoodreads(GOODREADS);
    expect(dune).toMatchObject({ year: 1965, author: "Frank Herbert", type: "libro" });
  });
});

describe("detectSource / parseExport", () => {
  it("detecta por encabezados", () => {
    expect(detectSource(LETTERBOXD_RATINGS)).toBe("letterboxd");
    expect(detectSource(GOODREADS)).toBe("goodreads");
    expect(detectSource("foo,bar\n1,2")).toBeNull();
  });
  it("parseExport devuelve [] para archivos desconocidos", () => {
    expect(parseExport("foo,bar\n1,2")).toEqual({ source: null, rows: [] });
  });
});
