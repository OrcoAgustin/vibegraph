"use client";

import { useActionState, useState } from "react";
import { login, signup, type AuthState } from "./actions";

export default function LoginPage() {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [loginState, loginAction, loginPending] = useActionState<AuthState, FormData>(login, {});
  const [signupState, signupAction, signupPending] = useActionState<AuthState, FormData>(signup, {});

  const isLogin = mode === "login";
  const state = isLogin ? loginState : signupState;
  const pending = isLogin ? loginPending : signupPending;

  return (
    <main className="flex flex-1 items-center justify-center p-6">
      <div className="w-full max-w-sm">
        <h1 className="mb-1 text-3xl font-bold tracking-tight">Red de gustos</h1>
        <p className="mb-8 text-sm text-neutral-400">
          Lo que te gusta te lleva a lo que te va a gustar.
        </p>

        <div className="mb-6 grid grid-cols-2 rounded-lg bg-neutral-900 p-1 text-sm">
          <button
            type="button"
            onClick={() => setMode("login")}
            className={`rounded-md py-2 ${isLogin ? "bg-neutral-700 font-medium" : "text-neutral-400"}`}
          >
            Entrar
          </button>
          <button
            type="button"
            onClick={() => setMode("signup")}
            className={`rounded-md py-2 ${!isLogin ? "bg-neutral-700 font-medium" : "text-neutral-400"}`}
          >
            Crear cuenta
          </button>
        </div>

        <form action={isLogin ? loginAction : signupAction} className="space-y-3">
          <input
            name="username"
            placeholder="Usuario"
            autoComplete="username"
            required
            className="w-full rounded-lg border border-neutral-800 bg-neutral-900 px-3 py-2.5 outline-none focus:border-violet-500"
          />
          <input
            name="password"
            type="password"
            placeholder="Contraseña"
            autoComplete={isLogin ? "current-password" : "new-password"}
            required
            className="w-full rounded-lg border border-neutral-800 bg-neutral-900 px-3 py-2.5 outline-none focus:border-violet-500"
          />
          {!isLogin && (
            <input
              name="invite"
              placeholder="Código de invitación"
              className="w-full rounded-lg border border-neutral-800 bg-neutral-900 px-3 py-2.5 outline-none focus:border-violet-500"
            />
          )}
          {state.error && <p className="text-sm text-red-400">{state.error}</p>}
          <button
            disabled={pending}
            className="w-full rounded-lg bg-violet-600 py-2.5 font-medium hover:bg-violet-500 disabled:opacity-50"
          >
            {pending ? "..." : isLogin ? "Entrar" : "Crear cuenta"}
          </button>
        </form>
      </div>
    </main>
  );
}
