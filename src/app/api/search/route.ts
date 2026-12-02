import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { searchItems } from "@/lib/search";
import { ITEM_TYPES, type ItemType } from "@/lib/types";

export async function GET(request: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "No autorizado" }, { status: 401 });

  const type = request.nextUrl.searchParams.get("type") as ItemType | null;
  const q = request.nextUrl.searchParams.get("q") ?? "";
  if (!type || !ITEM_TYPES.includes(type)) {
    return NextResponse.json({ error: "Tipo inválido" }, { status: 400 });
  }
  const results = await searchItems(type, q);
  return NextResponse.json({ results });
}
