"use client";

import { useEffect, useId, useRef, useState } from "react";
import { validWhatsappDigits } from "@/lib/contact";
import { useI18n } from "@/components/LangProvider";
import type { Lang } from "@/lib/i18n";

function WhatsAppIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M17.47 14.38c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.16-.17.2-.35.22-.64.07-.3-.15-1.26-.46-2.39-1.47-.88-.79-1.48-1.76-1.65-2.06-.17-.3-.02-.46.13-.6.13-.14.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.03-.52-.07-.15-.67-1.6-.92-2.2-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.8.37-.27.3-1.03 1.02-1.03 2.48s1.07 2.88 1.21 3.07c.15.2 2.1 3.2 5.08 4.49.71.3 1.26.49 1.7.63.71.22 1.36.19 1.87.12.57-.09 1.76-.72 2-1.41.25-.7.25-1.29.18-1.41-.08-.13-.28-.2-.57-.35M12.05 21.8h-.01a9.87 9.87 0 0 1-5.03-1.38l-.36-.22-3.74.99 1-3.65-.24-.37a9.86 9.86 0 0 1-1.51-5.26c0-5.45 4.44-9.88 9.89-9.88 2.64 0 5.12 1.03 6.99 2.9a9.82 9.82 0 0 1 2.89 6.99c0 5.45-4.44 9.88-9.88 9.88m8.41-18.3A11.82 11.82 0 0 0 12.05 0C5.5 0 .16 5.33.16 11.89c0 2.1.55 4.14 1.59 5.95L.06 24l6.3-1.65a11.88 11.88 0 0 0 5.68 1.45h.01c6.55 0 11.89-5.34 11.89-11.9 0-3.18-1.24-6.16-3.48-8.41" />
    </svg>
  );
}

/** Ready-made first messages: the client taps one and WhatsApp opens with it written. */
function options(salon: string, lang: Lang) {
  // 1.20: visitors on the English pages write to the studio in English.
  if (lang === "en") return [
    { label: "I'd like to book", text: `Hi ${salon}, I'd like to book an appointment. What times do you have available?` },
    { label: "Prices and designs", text: `Hi ${salon}, could you share your prices and some designs?` },
    { label: "Change or cancel my appointment", text: `Hi ${salon}, I need to change my appointment. My reference is: ` },
    { label: "Another question", text: `Hi ${salon}, I have a question: ` },
  ];
  return [
    { label: "Quiero reservar una cita", text: `Hola ${salon}, quiero reservar una cita. ¿Qué horarios tienen disponibles?` },
    { label: "Precios y diseños", text: `Hola ${salon}, ¿me comparten precios y algunos diseños?` },
    { label: "Cambiar o cancelar mi cita", text: `Hola ${salon}, necesito cambiar mi cita. Mi referencia es: ` },
    { label: "Tengo otra pregunta", text: `Hola ${salon}, tengo una pregunta: ` },
  ];
}

/** WhatsApp button: opens a short menu of ready-made messages for the studio. */
export default function WhatsAppButton({ whatsapp, salonName, className, inert }: { whatsapp: string | null | undefined; salonName: string; className: string; inert?: boolean }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const digits = validWhatsappDigits(whatsapp);
  const { t, lang } = useI18n();

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    const onPointer = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onPointer);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("pointerdown", onPointer); };
  }, [open]);

  if (!digits) return null;
  return (
    <div className={`wa ${className}`} ref={root} inert={inert}>
      {open ? (
        <div className="wa-panel" id={panelId} role="dialog" aria-label={t("Escríbenos por WhatsApp")}>
          <p><strong>{t("¿En qué te ayudamos?")}</strong>{t("Elige una opción y te abrimos WhatsApp con el mensaje listo.")}</p>
          <ul>
            {options(salonName, lang).map((option) => (
              <li key={option.label}>
                <a href={`https://wa.me/${digits}?text=${encodeURIComponent(option.text)}`} target="_blank" rel="noreferrer" onClick={() => setOpen(false)}>{option.label}</a>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <button type="button" className="wa-toggle" aria-expanded={open} aria-controls={open ? panelId : undefined} aria-label={t("Escríbenos por WhatsApp")} onClick={() => setOpen((value) => !value)}>
        <WhatsAppIcon />
      </button>
    </div>
  );
}
