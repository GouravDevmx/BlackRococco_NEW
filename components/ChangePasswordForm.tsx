"use client";

import { useState } from "react";
import { userMessage } from "@/lib/user-message";
import PasswordInput from "./PasswordInput";

export default function ChangePasswordForm() {
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError("");
    const form = new FormData(event.currentTarget);
    if (form.get("newPassword") !== form.get("confirmPassword")) {
      setError("Las contraseñas nuevas no coinciden.");
      setLoading(false);
      return;
    }
    try {
      const response = await fetch("/api/auth/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currentPassword: form.get("currentPassword"),
          newPassword: form.get("newPassword"),
        }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(data.error || "No fue posible cambiar la contraseña.");
      window.location.assign("/admin");
    } catch (reason) {
      setError(userMessage(reason, "No fue posible cambiar la contraseña."));
      setLoading(false);
    }
  }

  return (
    <form className="panel form-stack auth-card" onSubmit={submit}>
      <div><span className="eyebrow">Seguridad</span><h1>Cambia tu contraseña</h1><p className="muted">Debes establecer una contraseña personal antes de usar el panel.</p></div>
      <label>Contraseña actual<PasswordInput label="Contraseña actual" name="currentPassword" autoComplete="current-password" required /></label>
      <label>Nueva contraseña<PasswordInput label="Nueva contraseña" name="newPassword" autoComplete="new-password" required /></label>
      <label>Confirmar nueva contraseña<PasswordInput label="Confirmar nueva contraseña" name="confirmPassword" autoComplete="new-password" required /></label>
      <p className="fine-print">Mínimo 12 caracteres, con mayúscula, minúscula, número y símbolo.</p>
      {error ? <div className="alert error" role="alert">{error}</div> : null}
      <button className="button full" disabled={loading}>{loading ? "Guardando…" : "Guardar contraseña"}</button>
      {/* 1.20: a way back to the panel without changing anything. */}
      <a className="text-button" href="/admin">Volver al panel</a>
    </form>
  );
}
