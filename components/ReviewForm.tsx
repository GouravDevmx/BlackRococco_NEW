"use client";

import { useId, useState } from "react";
import { useT } from "@/components/LangProvider";

const MAX = 600;

/**
 * 1.18: "Escribir una reseña" at the end of the home page (and, verified, on a client's cita page
 * after her visit). The review waits for the salon to publish it.
 */
export default function ReviewForm({
  services = [],
  googleWriteUrl,
  access,
  defaultName = "",
  startOpen = false,
}: {
  services?: string[];
  googleWriteUrl: string | null;
  /** From the cita page: ties the review to that visit. */
  access?: { managementToken?: string; accessToken?: string };
  defaultName?: string;
  startOpen?: boolean;
}) {
  const id = useId();
  const [open, setOpen] = useState(startOpen);
  const [rating, setRating] = useState(0);
  const [name, setName] = useState(defaultName);
  const [text, setText] = useState("");
  const [service, setService] = useState("");
  const [website, setWebsite] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const t = useT();

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!rating) { setError(t("Elige de 1 a 5 estrellas.")); return; }
    setSending(true);
    setError("");
    try {
      const response = await fetch("/api/public/reviews", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, rating, text, service: service || null, website, ...access }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(data.error || t("No se pudo enviar tu reseña. Intenta de nuevo."));
      setSent(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("No se pudo enviar tu reseña."));
    } finally {
      setSending(false);
    }
  }

  if (sent) {
    // Everyone gets the same invitation, whatever her stars: Google forbids asking only happy clients.
    return (
      <div className="rv-done" role="status">
        <p><strong>{t("¡Gracias por tu reseña!")}</strong> {t("La publicamos en cuanto la revisemos.")}</p>
        {googleWriteUrl ? <p>{t("¿Nos ayudas a que más personas nos encuentren?")} <a href={googleWriteUrl} target="_blank" rel="noreferrer">{t("Compártela también en Google")}</a></p> : null}
      </div>
    );
  }

  if (!open) {
    return <button type="button" className="button secondary rv-open" onClick={() => setOpen(true)}>{t("Escribir una reseña")}</button>;
  }

  return (
    <form className="rv-form" onSubmit={submit} noValidate>
      <fieldset className="rv-stars">
        <legend>{t("Tu calificación")}</legend>
        {[1, 2, 3, 4, 5].map((value) => (
          <label key={value} className={value <= rating ? "on" : ""}>
            <input type="radio" name={`${id}-rating`} value={value} checked={rating === value} onChange={() => setRating(value)} />
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3.8 2.5 5.2 5.7.8-4.1 4 1 5.6L12 16.7l-5.1 2.7 1-5.6-4.1-4 5.7-.8L12 3.8Z" /></svg>
            <span className="sr-only">{value === 1 ? t("1 estrella") : t("{n} estrellas", { n: value })}</span>
          </label>
        ))}
      </fieldset>
      <label>{t("Tu nombre")}
        <input value={name} onChange={(event) => setName(event.target.value)} maxLength={80} autoComplete="given-name" required />
        <small>{t("Se publica solo tu nombre y la inicial de tu apellido.")}</small>
      </label>
      {!access && services.length ? (
        <label>{t("Servicio (opcional)")}
          <select value={service} onChange={(event) => setService(event.target.value)}>
            <option value="">{t("Sin especificar")}</option>
            {services.map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
        </label>
      ) : null}
      <label>{t("Tu reseña")}
        <textarea value={text} onChange={(event) => setText(event.target.value.slice(0, MAX))} rows={4} maxLength={MAX} required placeholder={t("¿Cómo fue tu experiencia?")} />
        <small>{t("{n} de {max}", { n: text.length, max: MAX })}</small>
      </label>
      <label className="rv-trap" aria-hidden="true">{t("Sitio web")}<input tabIndex={-1} autoComplete="off" value={website} onChange={(event) => setWebsite(event.target.value)} /></label>
      {error ? <p className="alert error" role="alert">{error}</p> : null}
      <div className="rv-actions">
        <button className="button" disabled={sending}>{sending ? t("Enviando…") : t("Enviar reseña")}</button>
        {!startOpen ? <button type="button" className="hm-link" onClick={() => setOpen(false)}>{t("Cancelar")}</button> : null}
      </div>
    </form>
  );
}
