"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ensureTags, retagEmpty } from "@/app/actions";

/**
 * Si hay obras sin rasgos, las taggea en lotes (modelo chico) y refresca la red al terminar.
 * `untagged`: obras nunca analizadas (tags null). `empty`: analizadas pero sin rasgos ([]),
 * que en la red caen en los grupos "sueltos": se pueden mandar a analizar de nuevo.
 */
export function TagRunner({ untagged, empty = 0 }: { untagged: number; empty?: number }) {
  const router = useRouter();
  const [left, setLeft] = useState(untagged);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const started = useRef(false);

  const run = useCallback(async () => {
    setRunning(true);
    setError(null);
    // Máximo 10 lotes por vez (400 obras) para no gastar de más si algo se traba.
    for (let i = 0; i < 10; i++) {
      const res = await ensureTags();
      if (res.error) {
        setError(res.error);
        break;
      }
      setLeft(res.remaining);
      if (res.remaining === 0 || res.tagged === 0) break;
    }
    setRunning(false);
    router.refresh();
  }, [router]);

  useEffect(() => {
    if (untagged === 0 || started.current) return;
    started.current = true;
    void run();
  }, [untagged, run]);

  const retryEmpty = async () => {
    setRunning(true);
    const { reset } = await retagEmpty();
    setLeft(reset);
    await run();
  };

  if (untagged === 0 && empty === 0 && !error) return null;

  const button = "ml-2 rounded-full bg-violet-800 px-3 py-0.5 text-violet-50 hover:bg-violet-700 disabled:opacity-50";
  return (
    <div className="rounded-lg border border-violet-900 bg-violet-950/40 px-4 py-2 text-sm text-violet-200" role="status">
      {error ? (
        <>
          No se pudieron analizar las obras: {error}.
          <button onClick={run} disabled={running} className={button}>
            Reintentar
          </button>
        </>
      ) : running ? (
        left > 0 ? (
          `Analizando rasgos de ${left} obras para armar la red...`
        ) : (
          "Listo, actualizando la red..."
        )
      ) : untagged > 0 ? (
        <>
          Quedan {untagged} obras sin analizar.
          <button onClick={run} className={button}>
            Seguir
          </button>
        </>
      ) : (
        <>
          {empty} obras quedaron sin rasgos, por eso aparecen en los grupos «sueltos».
          <button onClick={retryEmpty} className={button}>
            Volver a analizar
          </button>
        </>
      )}
    </div>
  );
}
