import { describe, expect, it } from "vitest";
import { contactChannel, formatWhatsapp, instagramHandle, validTelNumber, validWhatsappDigits, whatsappLink } from "../lib/contact";
import { cancellationPolicyText, cancellationWindow, CHANGE_POLICY } from "../lib/policy-copy";
import { assertCustomerCancellationAllowed, canCustomerCancel } from "../lib/status-policy";
import { faqItems, brand } from "../lib/brand";
import { depositLine } from "../lib/deposit-copy";

/** BR-03: one cancellation/change policy, the same in every view and in the server decision. */

describe("cancellation window copy", () => {
  it("covers 0, 1, a typical value, whole days and the 720-hour maximum", () => {
    expect(cancellationWindow(0)).toBe("hasta la hora de inicio de tu cita");
    expect(cancellationWindow(1)).toBe("hasta 1 hora antes de tu cita");
    expect(cancellationWindow(4)).toBe("hasta 4 horas antes de tu cita");
    expect(cancellationWindow(24)).toBe("hasta 24 horas antes de tu cita");
    expect(cancellationWindow(48)).toBe("hasta 2 días antes de tu cita");
    expect(cancellationWindow(720)).toBe("hasta 30 días antes de tu cita");
    expect(cancellationPolicyText(1)).toBe("Puedes cancelar en línea hasta 1 hora antes de tu cita.");
  });

  it("is the sentence the homepage promise and the FAQ use", () => {
    expect(CHANGE_POLICY).toBe("Para cambiar tu horario, comunícate con el estudio.");
    expect(brand.trust.some((item) => item.text === `Cancela en línea. ${CHANGE_POLICY}`)).toBe(true);
    const answer = faqItems(4).find((item) => /cancelar o cambiar/i.test(item.q))!.a;
    expect(answer).toContain(CHANGE_POLICY);
    expect(answer).toContain("hasta 4 horas antes de tu cita");
    expect(faqItems(null).find((item) => /cancelar o cambiar/i.test(item.q))!.a).not.toMatch(/\d+ horas/);
  });
});

describe("server cancellation eligibility at the cutoff", () => {
  const start = new Date("2026-12-20T18:00:00.000Z");
  const cutoffHours = 4;
  const T = new Date(start.getTime() - cutoffHours * 3_600_000);

  it("is inclusive at the cutoff: earlier and exactly at T are eligible, 1 ms later is not", () => {
    expect(canCustomerCancel("CONFIRMED", start, cutoffHours, new Date(T.getTime() - 1))).toBe(true);
    expect(canCustomerCancel("CONFIRMED", start, cutoffHours, T)).toBe(true);
    expect(canCustomerCancel("CONFIRMED", start, cutoffHours, new Date(T.getTime() + 1))).toBe(false);
    expect(() => assertCustomerCancellationAllowed("CONFIRMED", start, cutoffHours, new Date(T.getTime() + 1))).toThrow(
      "La cancelación en línea era hasta 4 horas antes de tu cita.",
    );
  });

  it("with a cutoff of 0 a client can cancel up to the start time", () => {
    expect(canCustomerCancel("PENDING", start, 0, start)).toBe(true);
    expect(canCustomerCancel("PENDING", start, 0, new Date(start.getTime() + 1))).toBe(false);
  });

  it("only pending and confirmed visits have a customer cancel path", () => {
    const early = new Date(start.getTime() - 10 * 86_400_000);
    const statuses = ["PENDING", "CONFIRMED", "CHECKED_IN", "IN_SERVICE", "COMPLETED", "CANCELLED", "NO_SHOW"] as const;
    expect(statuses.filter((status) => canCustomerCancel(status, start, cutoffHours, early))).toEqual(["PENDING", "CONFIRMED"]);
  });
});

describe("contact channel for a change request", () => {
  const message = "Hola, quiero cambiar el horario de mi cita BR-20261220-ABC.";

  it("prefers WhatsApp, then a phone call, then plain guidance", () => {
    expect(contactChannel({ whatsapp: "+52 33 1234 5678", phone: "33 1111 2222", message }).kind).toBe("whatsapp");
    expect(contactChannel({ whatsapp: null, phone: "33 1111 2222", message })).toEqual({ kind: "phone", href: "tel:3311112222", label: "Llamar al estudio" });
    expect(contactChannel({ whatsapp: "", phone: "", message })).toEqual({ kind: "none" });
  });

  it("a Mexican number saved without +52 still opens the right chat (live bug until 1.11.1)", () => {
    expect(validWhatsappDigits("3312345678")).toBe("523312345678");
    expect(validWhatsappDigits("33 1234 5678")).toBe("523312345678");
    expect(whatsappLink("33 1234 5678")).toMatch(/^https:\/\/wa\.me\/523312345678\?/);
    expect(validWhatsappDigits("+52 33 1234 5678")).toBe("523312345678");
    expect(validWhatsappDigits("+1 415 555 0101")).toBe("14155550101");
    expect(formatWhatsapp("3312345678")).toBe("+52 33 1234 5678");
    expect(formatWhatsapp("+1 415 555 0101")).toBe("+14155550101");
    expect(formatWhatsapp("123")).toBeNull();
  });

  it("never builds a dead link from an invalid number", () => {
    expect(validWhatsappDigits("12345")).toBeNull();
    expect(whatsappLink("12345")).toBeNull();
    expect(validTelNumber("abc")).toBeNull();
    expect(contactChannel({ whatsapp: "12345", phone: "+52 (33) 1111-2222", message })).toEqual({ kind: "phone", href: "tel:+523311112222", label: "Llamar al estudio" });
    expect(contactChannel({ whatsapp: "12", phone: "99", message })).toEqual({ kind: "none" });
  });

  it("may carry the booking reference but nothing else", () => {
    const channel = contactChannel({ whatsapp: "+523312345678", phone: null, message });
    expect(channel.kind).toBe("whatsapp");
    if (channel.kind === "whatsapp") {
      expect(decodeURIComponent(channel.href)).toContain("BR-20261220-ABC");
      expect(channel.href).not.toMatch(/#|token|m%3A|a%3A/i);
    }
  });
});

describe("Instagram handle from Configuración", () => {
  it("accepts the handle however it is pasted, and nothing else", () => {
    for (const value of ["blackrococo.gdl", "@blackrococo.gdl", "https://www.instagram.com/blackrococo.gdl/", "instagram.com/blackrococo.gdl?igsh=abc"]) {
      expect(instagramHandle(value)).toBe("blackrococo.gdl");
    }
    for (const value of ["", "  ", "black rococo", "<script>", "a".repeat(31), null, undefined]) expect(instagramHandle(value)).toBeNull();
  });
});

describe("deposit answer in the FAQ follows the salon's rule", () => {
  const answer = (deposit?: string | null) => faqItems(4, deposit).find((item) => /anticipo/i.test(item.q))!.a;
  it("names the percent or fixed amount, says plainly when there is none, and stays general when unknown", () => {
    const percent = depositLine({ depositMode: "PERCENT", depositPercent: 30, depositFixedCents: 0 });
    expect(answer(percent)).toContain("anticipo del 30% del total");
    expect(answer(depositLine({ depositMode: "FIXED", depositPercent: 0, depositFixedCents: 15000 }))).toContain("anticipo de $150");
    expect(answer(depositLine({ depositMode: "NONE", depositPercent: 0, depositFixedCents: 0 }))).toBe("No pedimos anticipo: reservas en línea y pagas tu servicio en el estudio.");
    expect(answer(undefined)).toMatch(/^Si tu cita lo requiere/);
    for (const text of [answer(percent), answer(null), answer(undefined)]) expect(text).not.toMatch(/algunos servicios/i);
  });
});

describe("manos y pies question appears only when two specialists can work at once", () => {
  it("is listed with two or more specialists and says the visit lasts the longest service", () => {
    const find = (together: boolean) => faqItems(4, null, together).find((item) => /manos y pies/i.test(item.q));
    expect(find(false)).toBeUndefined();
    expect(find(true)!.a).toContain("dura lo que tarda el servicio más largo, no la suma");
  });
});
