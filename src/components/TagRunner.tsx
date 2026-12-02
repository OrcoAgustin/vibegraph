"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ensureTags } from "@/app/actions";

/** Si hay obras sin rasgos, las taggea en lotes (modelo chico) y refresca la red al terminar. */
export function TagRunner({ untagged }: { untagged: number }) {
  const router = useRouter();
  const [left, setLeft] = useState(untagged);
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (untagged === 0 || started.current) return;
    started.current = true;
    (async () => {
      // Máximo 10 lotes por visita (400 obras) para no gastar de más si algo se traba.
      for (let i = 0; i < 10; i++) {
        const res = await ensureTags();
        if (res.error) {
          setError(res.error);
          break;
        }
        setLeft(res.remaining);
        if (res.remaining === 0 || res.tagged === 0) break;
      }
      router.refresh();
    })();
  }, [untagged, router]);

  if (untagged === 0) return null;
  return (
    <div className="rounded-lg border border-violet-900 bg-violet-950/40 px-4 py-2 text-sm text-violet-200">
      {error
        ? `No se pudieron analizar las obras: ${error}`
        : left > 0
          ? `Analizando rasgos de ${left} obras para armar la red...`
          : "Listo, actualizando la red..."}
    </div>
  );
}
