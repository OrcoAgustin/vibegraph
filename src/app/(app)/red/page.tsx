import Link from "next/link";
import { requireUser } from "@/lib/supabase/server";
import { buildGraph, type GraphItem } from "@/lib/graph";
import { RedDisc } from "@/components/RedDisc";
import { TagRunner } from "@/components/TagRunner";
import type { PathStep } from "@/lib/types";

type LikeRow = { rating: number | null; items: GraphItem | null };
type RecRow = { id: string; reason: string; path: PathStep[] | null; items: GraphItem | null };

export default async function RedPage() {
  const { supabase, user } = await requireUser();

  const [{ data: likes }, { data: recs }, { data: profile }] = await Promise.all([
    supabase
      .from("user_items")
      .select("rating, items(id, title, subtitle, year, type, image_url, tags)")
      .eq("user_id", user.id)
      .eq("status", "gusta")
      .returns<LikeRow[]>(),
    supabase
      .from("recommendations")
      .select("id, reason, path, items(id, title, subtitle, year, type, image_url, tags)")
      .eq("user_id", user.id)
      .or("feedback.is.null,feedback.eq.pendiente")
      .order("created_at", { ascending: false })
      .limit(60)
      .returns<RecRow[]>(),
    supabase.from("profiles").select("username").eq("id", user.id).maybeSingle<{ username: string | null }>(),
  ]);

  const likeRows = (likes ?? []).filter((l) => l.items);
  const untagged = likeRows.filter((l) => l.items!.tags === null).length;
  const empty = likeRows.filter((l) => Array.isArray(l.items!.tags) && l.items!.tags.length === 0).length;
  const graph = buildGraph({
    likes: likeRows.map((l) => ({ item: l.items!, rating: l.rating })),
    recs: (recs ?? []).filter((r) => r.items).map((r) => ({ id: r.id, item: r.items!, reason: r.reason, path: r.path })),
  });

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold">Mi red</h1>
        <p className="text-sm text-neutral-400">
          Tus gustos agrupados por rasgo, y cómo te llevan a lo que te recomendamos.
        </p>
      </div>

      <TagRunner untagged={untagged} empty={empty} />

      {likeRows.length === 0 ? (
        <p className="py-10 text-center text-neutral-500">
          Todavía no hay red. Cargá cosas en{" "}
          <Link href="/gustos" className="text-violet-300 hover:underline">
            Mis gustos
          </Link>
          .
        </p>
      ) : (
        <RedDisc graph={graph} me={profile?.username ?? undefined} />
      )}
    </div>
  );
}
