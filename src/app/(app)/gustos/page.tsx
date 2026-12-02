import Link from "next/link";
import { requireUser } from "@/lib/supabase/server";
import { SearchAdd } from "@/components/SearchAdd";
import { ItemRow } from "@/components/ItemRow";
import { ImportPanel } from "@/components/ImportPanel";
import { ITEM_TYPES, TYPE_LABEL, type Item, type ItemType } from "@/lib/types";

type Row = { rating: number | null; items: Item | null };

export default async function GustosPage({ searchParams }: PageProps<"/gustos">) {
  const { tipo } = await searchParams;
  const filter = ITEM_TYPES.includes(tipo as ItemType) ? (tipo as ItemType) : null;
  const { supabase, user } = await requireUser();

  const { data } = await supabase
    .from("user_items")
    .select("rating, items(*)")
    .eq("user_id", user.id)
    .eq("status", "gusta")
    .order("rating", { ascending: false, nullsFirst: false })
    .order("updated_at", { ascending: false })
    .returns<Row[]>();

  const all = (data ?? []).filter((r) => r.items);
  const rows = filter ? all.filter((r) => r.items!.type === filter) : all;
  const counts = Object.fromEntries(ITEM_TYPES.map((t) => [t, all.filter((r) => r.items!.type === t).length]));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Mis gustos</h1>
        <p className="text-sm text-neutral-400">
          Buscá y puntuá. Lo que no te gustó también suma: ayuda a afinar.
        </p>
      </div>

      <SearchAdd />
      <ImportPanel />

      <div className="flex flex-wrap gap-1.5 text-sm">
        <Link
          href="/gustos"
          className={`rounded-full px-3 py-1 ${!filter ? "bg-neutral-200 text-neutral-900" : "bg-neutral-800 text-neutral-300"}`}
        >
          Todo ({all.length})
        </Link>
        {ITEM_TYPES.map((t) => (
          <Link
            key={t}
            href={`/gustos?tipo=${t}`}
            className={`rounded-full px-3 py-1 ${filter === t ? "bg-neutral-200 text-neutral-900" : "bg-neutral-800 text-neutral-300"}`}
          >
            {TYPE_LABEL[t]} ({counts[t]})
          </Link>
        ))}
      </div>

      <ul className="space-y-1">
        {rows.map((r) => (
          <ItemRow key={r.items!.id} item={r.items!} rating={r.rating} />
        ))}
        {rows.length === 0 && (
          <p className="py-10 text-center text-neutral-500">Todavía no cargaste nada acá.</p>
        )}
      </ul>
    </div>
  );
}
