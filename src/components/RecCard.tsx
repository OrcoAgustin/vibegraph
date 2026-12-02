"use client";

import { useTransition } from "react";
import { recFeedback } from "@/app/actions";
import type { Item, PathStep } from "@/lib/types";
import { Poster, TypeBadge } from "./Poster";
import { Stars } from "./Stars";

export function RecCard({
  id,
  item,
  reason,
  path,
}: {
  id: string;
  item: Item;
  reason: string;
  path: PathStep[] | null;
}) {
  const [busy, startTransition] = useTransition();

  return (
    <article className={`flex gap-4 rounded-xl border border-neutral-800 bg-neutral-900/50 p-4 ${busy ? "opacity-50" : ""}`}>
      <Poster src={item.image_url} type={item.type} className="h-36 w-24" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-lg font-semibold leading-tight">{item.title}</h3>
          <TypeBadge type={item.type} />
        </div>
        <p className="text-sm text-neutral-400">{[item.subtitle, item.year].filter(Boolean).join(" · ")}</p>
        <p className="mt-2 text-sm">{reason}</p>

        {path && path.length > 0 && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-neutral-400">
            {path.map((step, i) => (
              <span key={i} className="flex items-center gap-1.5">
                <span className="rounded bg-neutral-800 px-1.5 py-0.5 text-neutral-200">{step.desde}</span>
                <span>→ {step.rasgo} →</span>
              </span>
            ))}
            <span className="rounded bg-violet-600/20 px-1.5 py-0.5 text-violet-200">{item.title}</span>
          </div>
        )}

        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
          <div className="flex items-center gap-1.5">
            <span className="text-neutral-500">Ya lo vi:</span>
            <Stars
              value={null}
              size="text-lg"
              disabled={busy}
              onChange={(r) => startTransition(() => recFeedback(id, "visto", r))}
            />
          </div>
          <button
            disabled={busy}
            onClick={() => startTransition(() => recFeedback(id, "pendiente"))}
            className="text-violet-300 hover:underline"
          >
            A pendientes
          </button>
          <button
            disabled={busy}
            onClick={() => startTransition(() => recFeedback(id, "no_interesa"))}
            className="text-neutral-500 hover:underline"
          >
            No me interesa
          </button>
        </div>
      </div>
    </article>
  );
}
