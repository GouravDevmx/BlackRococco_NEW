"use client";

import { useState } from "react";
import { userMessage } from "@/lib/user-message";
import PasswordInput from "./PasswordInput";

export default function AdminLogin() {
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError("");
    const form = new FormData(event.currentTarget);
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: form.get("email"), password: form.get("password") }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
        mustChangePassword?: boolean;
      };
      if (!response.ok) throw new Error(data.error || "No fue posible iniciar sesión.");
      window.location.assign(data.mustChangePassword ? "/admin/change-password" : "/admin");
    } catch (reason) {
      setError(userMessage(reason, "No fue posible iniciar sesión."));
      setLoading(false);
    }
  }

  return (
    <form className="panel form-stack auth-card" onSubmit={submit}>
      <div><span className="eyebrow">Área privada</span><h1>Acceso del personal</h1><p className="muted">Usa tu cuenta individual. Los intentos repetidos bloquean temporalmente el acceso.</p></div>
      <label>Correo electrónico<input type="email" name="email" autoComplete="username" required autoFocus /></label>
      <label>Contraseña<PasswordInput label="Contraseña" name="password" autoComplete="current-password" required /></label>
      {error ? <div className="alert error" role="alert">{error}</div> : null}
      <button className="button full" disabled={loading}>{loading ? "Ingresando…" : "Entrar"}</button>
      <p className="fine-print centered"><a className="text-link" href="/admin/setup">Configurar la primera cuenta</a></p>
    </form>
  );
}
