"use client";

import { useState } from "react";
import { importBatch } from "@/app/actions";
import { parseExport, type ImportRow, type ImportSource } from "@/lib/importers";

const CHUNK = 20;
const SOURCE_LABEL: Record<ImportSource, string> = { letterboxd: "Letterboxd", goodreads: "Goodreads" };

/** Sube un CSV de Letterboxd o Goodreads, lo lee en el navegador y lo importa de a 20 filas. */
export function ImportPanel({ importFn = importBatch }: { importFn?: typeof importBatch }) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [source, setSource] = useState<ImportSource | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ done: number; imported: number; notFound: string[] } | null>(null);
  const [running, setRunning] = useState(false);

  async function onFile(file: File) {
    setError(null);
    setProgress(null);
    const text = await file.text();
    const parsed = parseExport(text, file.name);
    if (!parsed.source) {
      setRows([]);
      setSource(null);
      setError("No reconozco ese archivo. Subí ratings.csv / watched.csv / watchlist.csv de Letterboxd o el export de Goodreads.");
      return;
    }
    setSource(parsed.source);
    setRows(parsed.rows);
  }

  async function run() {
    setRunning(true);
    let imported = 0;
    const notFound: string[] = [];
    for (let i = 0; i < rows.length; i += CHUNK) {
      try {
        const res = await importFn(rows.slice(i, i + CHUNK));
        imported += res.imported;
        notFound.push(...res.notFound);
      } catch {
        notFound.push(...rows.slice(i, i + CHUNK).map((r) => r.title));
      }
      setProgress({ done: Math.min(i + CHUNK, rows.length), imported, notFound: [...notFound] });
    }
    setRunning(false);
  }

  if (!open) {
    return (
      <button onClick={() => setOpen(true)} className="text-sm text-violet-300 hover:underline">
        Importar desde Letterboxd o Goodreads
      </button>
    );
  }

  const rated = rows.filter((r) => r.rating !== null).length;
  const pend = rows.filter((r) => r.status === "pendiente").length;

  return (
    <div className="space-y-3 rounded-xl border border-neutral-800 bg-neutral-900/50 p-4 text-sm">
      <div className="flex items-start justify-between">
        <div>
          <p className="font-medium">Importar</p>
          <p className="text-neutral-400">
            Letterboxd: Settings → Data → Export (subí <code>ratings.csv</code>, <code>watched.csv</code> o{" "}
            <code>watchlist.csv</code>). Goodreads: My Books → Import and export → Export Library.
          </p>
        </div>
        <button onClick={() => setOpen(false)} className="text-neutral-500 hover:text-white" aria-label="Cerrar">
          ✕
        </button>
      </div>

      <input
        type="file"
        accept=".csv,text/csv"
        aria-label="Archivo CSV"
        disabled={running}
        onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])}
        className="block text-neutral-300 file:mr-3 file:rounded-md file:border-0 file:bg-neutral-800 file:px-3 file:py-1.5 file:text-neutral-200"
      />

      {error && <p className="text-red-400">{error}</p>}

      {source && rows.length > 0 && !progress && (
        <div className="flex items-center justify-between gap-3">
          <p>
            {SOURCE_LABEL[source]}: {rows.length} obras ({rated} con puntaje{pend ? `, ${pend} a pendientes` : ""}).
          </p>
          <button
            onClick={run}
            disabled={running}
            className="rounded-lg bg-violet-600 px-3 py-1.5 font-medium hover:bg-violet-500 disabled:opacity-50"
          >
            Importar
          </button>
        </div>
      )}

      {progress && (
        <div className="space-y-1">
          <div className="h-2 overflow-hidden rounded bg-neutral-800">
            <div className="h-full bg-violet-500 transition-all" style={{ width: `${(progress.done / rows.length) * 100}%` }} />
          </div>
          <p role="status">
            {running ? "Importando" : "Listo"}: {progress.done}/{rows.length} procesadas, {progress.imported} importadas
            {progress.notFound.length ? `, ${progress.notFound.length} sin encontrar` : ""}.
          </p>
          {!running && progress.notFound.length > 0 && (
            <details className="text-neutral-400">
              <summary className="cursor-pointer">Ver las que no se encontraron</summary>
              <p className="mt-1">{progress.notFound.join(" · ")}</p>
            </details>
          )}
        </div>
      )}
    </div>
  );
}
