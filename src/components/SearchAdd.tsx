"use client";

import { useEffect, useState, useTransition } from "react";
import { addItem } from "@/app/actions";
import { ITEM_TYPES, TYPE_LABEL, type ItemType, type SearchResult } from "@/lib/types";
import { Poster } from "./Poster";
import { Stars } from "./Stars";

export function SearchAdd() {
  const [type, setType] = useState<ItemType>("pelicula");
  const [q, setQ] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<SearchResult | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  // Autocompletar con debounce: busca 350 ms después de que dejás de tipear.
  useEffect(() => {
    if (q.trim().length < 2) {
      setResults([]);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await fetch(`/api/search?type=${type}&q=${encodeURIComponent(q)}`, {
          signal: controller.signal,
        });
        const data = await res.json();
        setResults(data.results ?? []);
      } catch {
        /* búsqueda cancelada */
      } finally {
        setLoading(false);
      }
    }, 350);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [q, type]);

  function save(rating: number | null, status: "gusta" | "pendiente") {
    if (!selected) return;
    const item = selected;
    startTransition(async () => {
      try {
        await addItem(item, rating, status);
        setMessage(`${item.title} ${status === "gusta" ? "agregado a tus gustos" : "agregado a pendientes"}.`);
        setSelected(null);
        setQ("");
        setResults([]);
      } catch {
        setMessage("No se pudo guardar. Probá de nuevo.");
      }
    });
  }

  return (
    <div className="rounded-xl border border-neutral-800 bg-neutral-900/50 p-4">
      <div className="mb-3 flex flex-wrap gap-1.5">
        {ITEM_TYPES.map((t) => (
          <button
            key={t}
            onClick={() => {
              setType(t);
              setSelected(null);
            }}
            className={`rounded-full px-3 py-1 text-sm ${
              t === type ? "bg-violet-600 text-white" : "bg-neutral-800 text-neutral-300 hover:bg-neutral-700"
            }`}
          >
            {TYPE_LABEL[t]}
          </button>
        ))}
      </div>

      <input
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setSelected(null);
          setMessage(null);
        }}
        placeholder={`Buscá ${TYPE_LABEL[type].toLowerCase()}...`}
        className="w-full rounded-lg border border-neutral-800 bg-neutral-950 px-3 py-2.5 outline-none focus:border-violet-500"
      />

      {message && <p className="mt-2 text-sm text-emerald-400">{message}</p>}

      {selected ? (
        <div className="mt-3 flex gap-3 rounded-lg bg-neutral-800/60 p-3">
          <Poster src={selected.image_url} type={selected.type} />
          <div className="flex-1">
            <p className="font-medium">{selected.title}</p>
            <p className="text-sm text-neutral-400">
              {[selected.subtitle, selected.year].filter(Boolean).join(" · ")}
            </p>
            <p className="mt-3 text-sm text-neutral-400">¿Cuánto te gustó?</p>
            <Stars value={null} onChange={(r) => save(r, "gusta")} disabled={pending} size="text-2xl" />
            <div className="mt-2 flex gap-3 text-sm">
              <button disabled={pending} onClick={() => save(null, "pendiente")} className="text-violet-300 hover:underline">
                No lo vi, a pendientes
              </button>
              <button onClick={() => setSelected(null)} className="text-neutral-500 hover:underline">
                Cancelar
              </button>
            </div>
          </div>
        </div>
      ) : (
        (results.length > 0 || loading) && (
          <ul className="mt-2 max-h-96 overflow-y-auto">
            {loading && results.length === 0 && <li className="p-2 text-sm text-neutral-500">Buscando...</li>}
            {results.map((r) => (
              <li key={`${r.source}-${r.external_id}`}>
                <button
                  onClick={() => setSelected(r)}
                  className="flex w-full items-center gap-3 rounded-lg p-2 text-left hover:bg-neutral-800"
                >
                  <Poster src={r.image_url} type={r.type} className="h-14 w-10" />
                  <div>
                    <p className="text-sm font-medium">{r.title}</p>
                    <p className="text-xs text-neutral-400">{[r.subtitle, r.year].filter(Boolean).join(" · ")}</p>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )
      )}
    </div>
  );
}
