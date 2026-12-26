"use client";

import { useState } from "react";
import { userMessage } from "@/lib/user-message";
import PasswordInput from "./PasswordInput";

export default function SetupForm() {
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError("");
    const form = new FormData(event.currentTarget);
    if (form.get("password") !== form.get("confirmPassword")) {
      setError("Las contraseñas no coinciden.");
      setLoading(false);
      return;
    }
    try {
      const response = await fetch("/api/setup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: form.get("name"),
          email: form.get("email"),
          password: form.get("password"),
          bootstrapToken: form.get("bootstrapToken"),
        }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(data.error || "No fue posible completar la configuración.");
      window.location.assign("/admin");
    } catch (reason) {
      setError(userMessage(reason, "No fue posible completar la configuración."));
      setLoading(false);
    }
  }

  return (
    <form className="panel form-stack auth-card" onSubmit={submit}>
      <div><span className="eyebrow">Primer despliegue</span><h1>Crea la cuenta propietaria</h1><p className="muted">El token de configuración se define como secreto del servidor y solo funciona antes de crear la primera cuenta.</p></div>
      <label>Nombre<input name="name" required minLength={2} autoComplete="name" /></label>
      <label>Correo<input name="email" type="email" required autoComplete="email" /></label>
      <label>Contraseña<PasswordInput label="Contraseña" name="password" required autoComplete="new-password" aria-describedby="password-help" /></label>
      <p id="password-help" className="fine-print">Mínimo 12 caracteres, con mayúscula, minúscula, número y símbolo.</p>
      <label>Confirmar contraseña<PasswordInput label="Confirmar contraseña" name="confirmPassword" required autoComplete="new-password" /></label>
      <label>Token ADMIN_BOOTSTRAP_TOKEN<PasswordInput label="Token ADMIN_BOOTSTRAP_TOKEN" name="bootstrapToken" required autoComplete="off" /></label>
      {error ? <div className="alert error" role="alert">{error}</div> : null}
      <button className="button full" disabled={loading}>{loading ? "Configurando…" : "Crear cuenta y entrar"}</button>
    </form>
  );
}
