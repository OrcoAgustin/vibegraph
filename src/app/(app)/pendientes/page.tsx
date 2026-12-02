import { requireUser } from "@/lib/supabase/server";
import { ItemRow } from "@/components/ItemRow";
import type { Item } from "@/lib/types";

type Row = { items: Item | null };

export default async function PendientesPage() {
  const { supabase, user } = await requireUser();
  const { data } = await supabase
    .from("user_items")
    .select("items(*)")
    .eq("user_id", user.id)
    .eq("status", "pendiente")
    .order("updated_at", { ascending: false })
    .returns<Row[]>();

  const rows = (data ?? []).filter((r) => r.items);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Pendientes</h1>
        <p className="text-sm text-neutral-400">
          Lo que guardaste para después. Cuando lo veas, puntualo y pasa a tus gustos.
        </p>
      </div>
      <ul className="space-y-1">
        {rows.map((r) => (
          <ItemRow key={r.items!.id} item={r.items!} rating={null} pendingList />
        ))}
        {rows.length === 0 && <p className="py-10 text-center text-neutral-500">No tenés pendientes.</p>}
      </ul>
    </div>
  );
}
