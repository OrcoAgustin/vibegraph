import Link from "next/link";
import { requireUser } from "@/lib/supabase/server";
import { remainingToday } from "@/lib/recommend";
import { RecButton } from "@/components/RecButton";
import { RecCard } from "@/components/RecCard";
import type { Item, PathStep } from "@/lib/types";

type RecRow = { id: string; reason: string; path: PathStep[] | null; items: Item | null };

export default async function HomePage() {
  const { supabase, user } = await requireUser();

  const [{ data: recs }, { count: likesCount }, remaining] = await Promise.all([
    supabase
      .from("recommendations")
      .select("id, reason, path, items(*)")
      .eq("user_id", user.id)
      .is("feedback", null)
      .order("created_at", { ascending: false })
      .limit(15)
      .returns<RecRow[]>(),
    supabase
      .from("user_items")
      .select("item_id", { count: "exact", head: true })
      .eq("user_id", user.id)
      .eq("status", "gusta"),
    remainingToday(supabase, user.id),
  ]);

  const list = (recs ?? []).filter((r) => r.items);

  return (
    <div>
      <div className="mb-6 flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Para vos</h1>
          <p className="text-sm text-neutral-400">
            Recomendaciones cruzadas a partir de tus {likesCount ?? 0} gustos.
          </p>
        </div>
        <RecButton remaining={remaining} hasRecs={list.length > 0} />
      </div>

      {(likesCount ?? 0) < 5 && (
        <div className="mb-6 rounded-xl border border-dashed border-neutral-700 p-6 text-center text-sm text-neutral-400">
          Cargá al menos 5 cosas en{" "}
          <Link href="/gustos" className="text-violet-300 hover:underline">
            Mis gustos
          </Link>{" "}
          para empezar a recibir recomendaciones. Mientras más cargues y más variado, mejor.
        </div>
      )}

      <div className="space-y-4">
        {list.map((r) => (
          <RecCard key={r.id} id={r.id} item={r.items!} reason={r.reason} path={r.path} />
        ))}
        {list.length === 0 && (likesCount ?? 0) >= 5 && (
          <p className="py-10 text-center text-neutral-500">No tenés recomendaciones nuevas. Pedí más arriba.</p>
        )}
      </div>
    </div>
  );
}
