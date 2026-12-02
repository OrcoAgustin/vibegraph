"use client";

import { useTransition } from "react";
import { removeItem, setRating } from "@/app/actions";
import type { Item } from "@/lib/types";
import { Poster, TypeBadge } from "./Poster";
import { Stars } from "./Stars";

/** Fila de una obra en "Mis gustos" o "Pendientes". */
export function ItemRow({
  item,
  rating,
  pendingList = false,
}: {
  item: Item;
  rating: number | null;
  pendingList?: boolean;
}) {
  const [busy, startTransition] = useTransition();

  return (
    <li className={`flex gap-3 rounded-lg p-2 hover:bg-neutral-900 ${busy ? "opacity-50" : ""}`}>
      <Poster src={item.image_url} type={item.type} className="h-16 w-11" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <p className="truncate font-medium">{item.title}</p>
          <TypeBadge type={item.type} />
        </div>
        <p className="truncate text-sm text-neutral-400">
          {[item.subtitle, item.year].filter(Boolean).join(" · ")}
        </p>
        <div className="mt-1 flex items-center gap-3">
          {pendingList && <span className="text-xs text-neutral-500">¿Ya lo viste? Puntualo:</span>}
          <Stars
            value={rating}
            size="text-lg"
            disabled={busy}
            onChange={(r) => startTransition(() => setRating(item.id, r))}
          />
        </div>
      </div>
      <button
        onClick={() => startTransition(() => removeItem(item.id))}
        disabled={busy}
        className="self-start px-2 text-neutral-600 hover:text-red-400"
        aria-label="Quitar"
        title="Quitar"
      >
        ✕
      </button>
    </li>
  );
}
