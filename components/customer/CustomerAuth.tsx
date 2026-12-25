"use client";

import { useEffect, useState } from "react";
import { userMessage } from "@/lib/user-message";

type CodeResponse = { requestId?: string; destination?: string | null; debugCode?: string; error?: string };
type VerifyResponse = { ok?: boolean; newAccount?: boolean; welcomeCoupon?: boolean; error?: string };

const MONTHS = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const RESEND_SECONDS = 45;

async function post<T>(url: string, body: unknown): Promise<{ ok: boolean; data: T }> {
  const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = (await response.json().catch(() => ({}))) as T;
  return { ok: response.ok, data };
}

export default function CustomerAuth({ onSignedIn }: { onSignedIn: (result: { newAccount: boolean; welcomeCoupon: boolean }) => void }) {
  const [mode, setMode] = useState<"signup" | "login">("signup");
  const [step, setStep] = useState<"details" | "code">("details");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [birthMonth, setBirthMonth] = useState("");
  const [birthDay, setBirthDay] = useState("");
  const [acceptPrivacy, setAcceptPrivacy] = useState(false);
  const [requestId, setRequestId] = useState("");
  const [destination, setDestination] = useState<string | null>(null);
  const [debugCode, setDebugCode] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [resendIn, setResendIn] = useState(0);

  useEffect(() => {
    if (resendIn <= 0) return;
    const timer = window.setTimeout(() => setResendIn((value) => value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [resendIn]);

  const maxDay = birthMonth ? DAYS_IN_MONTH[Number(birthMonth) - 1] : 31;

  function switchMode(next: "signup" | "login") {
    setMode(next); setStep("details"); setError(""); setCode(""); setRequestId("");
  }

  async function sendCode(event?: React.FormEvent) {
    event?.preventDefault();
    setError("");
    if (mode === "signup" && Boolean(birthMonth) !== Boolean(birthDay)) {
      setError("Elige el día y el mes de tu cumpleaños, o deja ambos vacíos.");
      return;
    }
    setBusy(true);
    try {
      const { ok, data } =
        mode === "signup"
          ? await post<CodeResponse>("/api/customer/auth/signup", {
              name,
              phone,
              birthMonth: birthMonth ? Number(birthMonth) : null,
              birthDay: birthDay ? Number(birthDay) : null,
              acceptPrivacy,
            })
          : await post<CodeResponse>("/api/customer/auth/request", { identifier: phone });
      if (!ok) throw new Error(data.error || "No pudimos enviar el código. Inténtalo de nuevo.");
      setRequestId(data.requestId || "");
      setDestination(data.destination ?? null);
      setDebugCode(data.debugCode || "");
      setStep("code");
      setResendIn(RESEND_SECONDS);
    } catch (reason) {
      setError(userMessage(reason, "No pudimos enviar el código."));
    } finally {
      setBusy(false);
    }
  }

  async function verify(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true); setError("");
    try {
      const { ok, data } = await post<VerifyResponse>("/api/customer/auth/verify", { requestId, code });
      if (!ok) throw new Error(data.error || "El código no es válido o venció.");
      onSignedIn({ newAccount: Boolean(data.newAccount), welcomeCoupon: Boolean(data.welcomeCoupon) });
    } catch (reason) {
      setError(userMessage(reason, "El código no es válido o venció."));
      setBusy(false);
    }
  }

  return (
    <div className="auth-shell">
      <div className="auth-tabs" role="tablist" aria-label="Acceso de clientas">
        <button type="button" role="tab" aria-selected={mode === "signup"} className={mode === "signup" ? "active" : ""} onClick={() => switchMode("signup")}>Crear cuenta</button>
        <button type="button" role="tab" aria-selected={mode === "login"} className={mode === "login" ? "active" : ""} onClick={() => switchMode("login")}>Ya tengo cuenta</button>
      </div>

      <div className="auth-body">
        {step === "details" ? (
          <form className="form-stack" onSubmit={sendCode}>
            <div className="auth-intro">
              <h2>{mode === "signup" ? "Tu espacio en Black Rococó" : "Bienvenida de nuevo"}</h2>
              <p>
                {mode === "signup"
                  ? "Guarda tus citas, tus fotos y tus cupones en un solo lugar. Te enviaremos un código por WhatsApp; no necesitas contraseña."
                  : "Escribe tu número de WhatsApp y te enviaremos un código para entrar."}
              </p>
            </div>
            {mode === "signup" ? (
              <label>Nombre y apellido<input value={name} onChange={(event) => setName(event.target.value)} required minLength={2} maxLength={100} autoComplete="name" /></label>
            ) : null}
            <label>
              WhatsApp
              <input value={phone} onChange={(event) => setPhone(event.target.value)} required inputMode="tel" autoComplete="tel" placeholder="33 1234 5678" minLength={7} maxLength={30} />
              <span className="field-hint">Número a 10 dígitos. Si es de otro país, incluye la lada.</span>
            </label>
            {mode === "signup" ? (
              <fieldset className="birthday-field">
                <legend>Cumpleaños <span className="field-hint">Opcional · te enviaremos un regalo ese mes</span></legend>
                <div className="field-grid two-columns">
                  <label className="sr-label">Día
                    <select value={birthDay} onChange={(event) => setBirthDay(event.target.value)} aria-label="Día">
                      <option value="">Día</option>
                      {Array.from({ length: maxDay }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1}</option>)}
                    </select>
                  </label>
                  <label className="sr-label">Mes
                    <select value={birthMonth} onChange={(event) => { setBirthMonth(event.target.value); if (event.target.value && Number(birthDay) > DAYS_IN_MONTH[Number(event.target.value) - 1]) setBirthDay(""); }} aria-label="Mes">
                      <option value="">Mes</option>
                      {MONTHS.map((month, index) => <option key={month} value={index + 1}>{month}</option>)}
                    </select>
                  </label>
                </div>
              </fieldset>
            ) : null}
            {mode === "signup" ? (
              <label className="checkbox-line">
                <input type="checkbox" checked={acceptPrivacy} onChange={(event) => setAcceptPrivacy(event.target.checked)} required />
                <span>Acepto que Black Rococó use mis datos para gestionar mis citas y enviarme mensajes por WhatsApp sobre ellas.</span>
              </label>
            ) : null}
            {error ? <div className="alert error" role="alert">{error}</div> : null}
            <button className="button large full" disabled={busy || (mode === "signup" && !acceptPrivacy)}>
              {busy ? "Enviando código…" : "Recibir código por WhatsApp"}
            </button>
            <p className="fine-print centered">
              {mode === "signup" ? "¿Ya reservaste antes con este número? Tu historial se vinculará automáticamente." : "¿Aún no tienes cuenta? "}
              {mode === "login" ? <button type="button" className="link-button" onClick={() => switchMode("signup")}>Créala en un minuto</button> : null}
            </p>
          </form>
        ) : (
          <form className="form-stack" onSubmit={verify}>
            <div className="auth-intro">
              <h2>Revisa tu WhatsApp</h2>
              <p>
                {destination
                  ? <>Enviamos un código de 6 dígitos al número <strong>{destination}</strong>.</>
                  : "Si tu número tiene una cuenta, recibirás un código de 6 dígitos en unos segundos."}
              </p>
            </div>
            <label>
              Código
              <input
                className="code-input"
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
                value={code}
                onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))}
                required
                autoComplete="one-time-code"
                autoFocus
              />
            </label>
            {debugCode ? <p className="fine-print">Modo de prueba · código: <strong>{debugCode}</strong></p> : null}
            {error ? <div className="alert error" role="alert">{error}</div> : null}
            <button className="button large full" disabled={busy || code.length !== 6}>{busy ? "Verificando…" : mode === "signup" ? "Crear mi cuenta" : "Entrar"}</button>
            <div className="auth-secondary">
              <button type="button" className="link-button" disabled={resendIn > 0 || busy} onClick={() => void sendCode()}>
                {resendIn > 0 ? `Reenviar código en ${resendIn}s` : "Reenviar código"}
              </button>
              <button type="button" className="link-button" onClick={() => { setStep("details"); setCode(""); setError(""); }}>Cambiar número</button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
