"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

// Supabase pide un email para el login. Como acá solo usamos usuario y contraseña,
// cada usuario se convierte en un email ficticio que nunca recibe nada.
const EMAIL_DOMAIN = "usuarios.red-de-gustos.app";
const toEmail = (username: string) => `${username}@${EMAIL_DOMAIN}`;
const USERNAME_RE = /^[a-z0-9_]{3,20}$/;

export type AuthState = { error?: string };

function readForm(formData: FormData) {
  const username = String(formData.get("username") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");
  return { username, password };
}

export async function login(_: AuthState, formData: FormData): Promise<AuthState> {
  const { username, password } = readForm(formData);
  if (!USERNAME_RE.test(username) || !password) {
    return { error: "Usuario o contraseña incorrectos." };
  }
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({
    email: toEmail(username),
    password,
  });
  if (error) return { error: "Usuario o contraseña incorrectos." };
  redirect("/");
}

export async function signup(_: AuthState, formData: FormData): Promise<AuthState> {
  const { username, password } = readForm(formData);
  const invite = String(formData.get("invite") ?? "").trim();

  const requiredInvite = process.env.INVITE_CODE;
  if (requiredInvite && invite !== requiredInvite) {
    return { error: "Código de invitación inválido." };
  }
  if (!USERNAME_RE.test(username)) {
    return { error: "El usuario tiene que tener de 3 a 20 caracteres: letras, números o _." };
  }
  if (password.length < 8) {
    return { error: "La contraseña tiene que tener al menos 8 caracteres." };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email: toEmail(username),
    password,
    options: { data: { username } },
  });
  if (error) {
    if (error.message.toLowerCase().includes("registered")) {
      return { error: "Ese usuario ya existe." };
    }
    return { error: "No se pudo crear la cuenta. Probá de nuevo." };
  }
  if (!data.session) {
    return {
      error:
        "Cuenta creada, pero Supabase pide confirmar el email. Desactivá 'Confirm email' en Authentication > Providers > Email.",
    };
  }
  redirect("/");
}

export async function logout() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
