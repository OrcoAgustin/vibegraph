import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { logout } from "../login/actions";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: profile } = await supabase.from("profiles").select("username").eq("id", user.id).single();

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col px-4">
      <header className="flex items-center justify-between py-5">
        <Link href="/" className="text-lg font-bold tracking-tight">
          Red de gustos
        </Link>
        <nav className="flex items-center gap-5 text-sm text-neutral-300">
          <Link href="/" className="hover:text-white">Inicio</Link>
          <Link href="/gustos" className="hover:text-white">Mis gustos</Link>
          <Link href="/pendientes" className="hover:text-white">Pendientes</Link>
          <Link href="/red" className="hover:text-white">Mi red</Link>
          <form action={logout}>
            <button className="text-neutral-500 hover:text-white" title="Salir">
              @{profile?.username ?? "yo"} · Salir
            </button>
          </form>
        </nav>
      </header>
      <main className="flex-1 pb-16">{children}</main>
    </div>
  );
}
