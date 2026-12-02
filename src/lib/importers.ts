import type { ItemType } from "./types";

// Lectura de exports. Todo puro: corre en el navegador (el archivo no se sube entero al servidor).
//
// Letterboxd: Settings > Data > Export your data → un .zip con ratings.csv, watched.csv, watchlist.csv, diary.csv
// Goodreads:  My Books > Import and export > Export Library → goodreads_library_export.csv

export type ImportRow = {
  type: ItemType;
  title: string;
  year: number | null;
  author: string | null;
  rating: number | null; // 1 a 5
  status: "gusta" | "pendiente";
};

export type ImportSource = "letterboxd" | "goodreads";

/** Parser CSV (RFC 4180): comillas, comas y saltos de línea dentro de campos, "" escapado, BOM. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inQuotes) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((f) => f.trim() !== ""));
}

/** CSV → objetos usando la primera fila como encabezados. */
export function csvToObjects(text: string): Record<string, string>[] {
  const [header, ...rows] = parseCsv(text);
  if (!header) return [];
  const keys = header.map((h) => h.trim());
  return rows.map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? "").trim()])));
}

const toYear = (s: string | undefined) => {
  const n = Number(s);
  return Number.isInteger(n) && n > 1000 && n < 3000 ? n : null;
};

/** 0.5–5 (con medias estrellas) → 1–5 entero. 0 o vacío → null (sin puntaje). */
export function toRating(s: string | undefined): number | null {
  const n = Number(s);
  if (!s || !Number.isFinite(n) || n <= 0) return null;
  return Math.min(5, Math.max(1, Math.round(n)));
}

/** Letterboxd: ratings.csv / watched.csv / diary.csv → vistas; watchlist.csv → pendientes. */
export function parseLetterboxd(text: string, fileName = ""): ImportRow[] {
  const isWatchlist = /watchlist/i.test(fileName);
  const byKey = new Map<string, ImportRow>();
  for (const r of csvToObjects(text)) {
    const title = r["Name"];
    if (!title) continue;
    const year = toYear(r["Year"]);
    const rating = isWatchlist ? null : toRating(r["Rating"]);
    const key = `${title}|${year}`;
    const prev = byKey.get(key);
    // En diary.csv una peli puede aparecer varias veces: se queda con el último puntaje no vacío.
    byKey.set(key, {
      type: "pelicula",
      title,
      year,
      author: null,
      rating: rating ?? prev?.rating ?? null,
      status: isWatchlist ? "pendiente" : "gusta",
    });
  }
  return [...byKey.values()];
}

/** Goodreads: "read" → gusta (con puntaje si tiene); "to-read" → pendiente. */
export function parseGoodreads(text: string): ImportRow[] {
  const out: ImportRow[] = [];
  for (const r of csvToObjects(text)) {
    const title = r["Title"];
    if (!title) continue;
    const shelf = (r["Exclusive Shelf"] ?? "").toLowerCase();
    if (shelf === "to-read") {
      out.push({
        type: "libro",
        title,
        year: toYear(r["Original Publication Year"]) ?? toYear(r["Year Published"]),
        author: r["Author"] || null,
        rating: null,
        status: "pendiente",
      });
      continue;
    }
    if (shelf && shelf !== "read" && shelf !== "currently-reading") continue;
    out.push({
      type: "libro",
      title,
      year: toYear(r["Original Publication Year"]) ?? toYear(r["Year Published"]),
      author: r["Author"] || null,
      rating: toRating(r["My Rating"]),
      status: "gusta",
    });
  }
  return out;
}

/** Detecta el origen por los encabezados del CSV. */
export function detectSource(text: string): ImportSource | null {
  const firstLine = text.replace(/^﻿/, "").split(/\r?\n/, 1)[0] ?? "";
  if (/Letterboxd URI/i.test(firstLine)) return "letterboxd";
  if (/Exclusive Shelf/i.test(firstLine) && /Title/.test(firstLine)) return "goodreads";
  return null;
}

export function parseExport(text: string, fileName = ""): { source: ImportSource | null; rows: ImportRow[] } {
  const source = detectSource(text);
  if (source === "letterboxd") return { source, rows: parseLetterboxd(text, fileName) };
  if (source === "goodreads") return { source, rows: parseGoodreads(text) };
  return { source: null, rows: [] };
}
