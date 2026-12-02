"use client";

import { useState, useTransition } from "react";
import { requestRecommendations } from "@/app/actions";

export function RecButton({ remaining, hasRecs }: { remaining: number; hasRecs: boolean }) {
  const [busy, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="flex flex-col items-end gap-1">
      <button
        disabled={busy || remaining <= 0}
        onClick={() =>
          startTransition(async () => {
            setError(null);
            const res = await requestRecommendations();
            if (res.error) setError(res.error);
          })
        }
        className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium hover:bg-violet-500 disabled:opacity-50"
      >
        {busy ? "Pensando... (unos segundos)" : hasRecs ? "Dame más" : "Recomendame algo"}
      </button>
      <span className="text-xs text-neutral-500">
        {remaining > 0 ? `Te quedan ${remaining} pedidos por hoy` : "Sin pedidos por hoy, volvé mañana"}
      </span>
      {error && <span className="max-w-xs text-right text-xs text-red-400">{error}</span>}
    </div>
  );
}
