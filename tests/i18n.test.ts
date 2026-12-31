import { describe, expect, it } from "vitest";
import { en } from "../lib/i18n/en";
import { localePath, otherLangPath, pageAlternates, pick, stripLang, tr } from "../lib/i18n";
import { requestLang } from "../lib/i18n/server";
import { DEFAULT_HOME, homeContent, homeContentSchema, say } from "../lib/home-content";
import { guideText, guides } from "../lib/guides";
import { faqItems } from "../lib/brand";
import { cancellationPolicyText } from "../lib/policy-copy";
import { depositLine } from "../lib/deposit-copy";
import { hoursSummary } from "../lib/seo";
// @ts-expect-error plain JavaScript helper shared with the command line
import { keys } from "../scripts/i18n-keys.mjs";

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();

describe("1.20 English pages", () => {
  it("has English for every text the client side shows", () => {
    const missing = (keys() as string[]).filter((key) => !(key in en));
    expect(missing).toEqual([]);
  });

  it("keeps the same {placeholders} in Spanish and English", () => {
    const broken = Object.entries(en).filter(([es, english]) => placeholders(es).join() !== placeholders(english).join());
    expect(broken).toEqual([]);
  });

  it("translates with placeholders and falls back to Spanish", () => {
    expect(tr("en", "Reservar cita")).toBe("Book now");
    expect(tr("es", "Reservar cita")).toBe("Reservar cita");
    expect(tr("en", "Servicios desde {price}", { price: "$350" })).toBe("Services from $350");
    expect(tr("en", "Texto sin traducción")).toBe("Texto sin traducción");
    expect(pick("en", "Manicura rusa", "Russian manicure")).toBe("Russian manicure");
    expect(pick("en", "Manicura rusa", " ")).toBe("Manicura rusa");
    expect(pick("es", "Manicura rusa", "Russian manicure")).toBe("Manicura rusa");
  });

  it("builds English addresses and the switch between languages", () => {
    expect(localePath("en", "/")).toBe("/en");
    expect(localePath("en", "/servicios/manicura-rusa")).toBe("/en/servicios/manicura-rusa");
    expect(localePath("en", "/#preguntas")).toBe("/en#preguntas");
    expect(localePath("en", "/booking?service=1")).toBe("/en/booking?service=1");
    expect(localePath("en", "/en/booking")).toBe("/en/booking");
    expect(localePath("en", "/admin")).toBe("/admin");
    expect(localePath("en", "https://instagram.com/x")).toBe("https://instagram.com/x");
    expect(localePath("es", "/booking")).toBe("/booking");
    expect(otherLangPath("/")).toBe("/en");
    expect(otherLangPath("/en")).toBe("/");
    expect(otherLangPath("/en/galeria")).toBe("/galeria");
    expect(otherLangPath("/galeria")).toBe("/en/galeria");
    expect(stripLang("/en/booking")).toBe("/booking");
    expect(stripLang("/booking")).toBe("/booking");
    expect(pageAlternates("en", "/guias")).toEqual({ canonical: "/en/guias", languages: { "es-MX": "/guias", en: "/en/guias", "x-default": "/guias" } });
  });

  it("writes the policies, deposit, hours and FAQ in English", () => {
    expect(cancellationPolicyText(24, "en")).toBe("You can cancel online up to 24 hours before your appointment.");
    expect(cancellationPolicyText(48, "en")).toBe("You can cancel online up to 2 days before your appointment.");
    const rule = { depositMode: "FIXED" as const, depositPercent: 0, depositFixedCents: 20_000, depositSmart: false, depositSmartMinutes: 90 };
    expect(depositLine(rule, "es-MX", "MXN", "en")).toBe("To confirm your appointment we ask for a deposit of $200; you pay for your service at the studio.");
    expect(depositLine(rule, "es-MX", "MXN")).toMatch(/^Para confirmar tu cita pedimos un anticipo de \$200/);
    const hours = [{ dayOfWeek: "Monday", opens: "10:00", closes: "19:00" }, { dayOfWeek: "Tuesday", opens: "10:00", closes: "19:00" }, { dayOfWeek: "Saturday", opens: "09:30", closes: "14:00" }];
    expect(hoursSummary(hours, "en")).toEqual(["Mon–Tue 10 am–7 pm", "Sat 9:30 am–2 pm"]);
    const faq = faqItems(24, null, true, "en");
    expect(faq[0].q).toBe("What is a Russian manicure?");
    expect(faq.some((item) => /hands and feet/i.test(item.q))).toBe(true);
    expect(faq.every((item) => !/[áéíóúñ¿]/.test(item.q + item.a))).toBe(true);
  });

  it("has every guide in English, with the same shape", () => {
    for (const guide of guides) {
      const english = guideText(guide, "en");
      expect(english.title).not.toBe(guide.title);
      expect(english.sections.length).toBe(guide.sections.length);
      expect(english.faq.length).toBe(guide.faq.length);
      expect(guideText(guide, "es").title).toBe(guide.title);
    }
  });
});

describe("1.20 home page content", () => {
  it("is the standard page when nothing was saved", () => {
    expect(homeContent(null)).toEqual(DEFAULT_HOME);
    expect(homeContent("nonsense")).toEqual(DEFAULT_HOME);
    expect(homeContentSchema.safeParse(DEFAULT_HOME).success).toBe(true);
  });

  it("keeps what the salon saved and fills the rest", () => {
    const saved = homeContent({ highlights: [{ value: "5,000+", label: { es: "clientas", en: "clients" } }], sections: { groups: false } });
    expect(saved.highlights).toEqual([{ value: "5,000+", label: { es: "clientas", en: "clients" } }]);
    expect(saved.sections.groups).toBe(false);
    expect(saved.sections.services).toBe(true);
    expect(saved.steps).toEqual(DEFAULT_HOME.steps);
  });

  it("drops a part that is not valid instead of breaking the page", () => {
    const saved = homeContent({ highlights: "not a list", steps: [{ title: { es: "x".repeat(500), en: "" }, text: { es: "", en: "" } }] });
    expect(saved.highlights).toEqual(DEFAULT_HOME.highlights);
    expect(saved.steps).toEqual(DEFAULT_HOME.steps);
  });

  it("shows the English text, or the Spanish when the English is empty", () => {
    expect(say({ es: "Hola", en: "Hello" }, "en")).toBe("Hello");
    expect(say({ es: "Hola", en: "" }, "en")).toBe("Hola");
    expect(say({ es: "Hola", en: "Hello" }, "es")).toBe("Hola");
  });

  it("starts with GS's highlights and the Google rating off", () => {
    expect(DEFAULT_HOME.highlights[0]).toEqual({ value: "4,000+", label: { es: "clientas satisfechas", en: "happy clients" } });
    expect(DEFAULT_HOME.showGoogleRating).toBe(true);
  });
});

describe("the language of an API call", () => {
  const call = (headers: Record<string, string>) => requestLang(new Request("https://salon.test/api/public/appointments", { headers: { host: "salon.test", ...headers } }));
  it("is the page she is on, whatever the browser loaded in the background", () => {
    expect(call({ referer: "https://salon.test/en/booking?service=a", cookie: "br_lang=es" })).toBe("en");
    expect(call({ referer: "https://salon.test/booking", cookie: "br_lang=en" })).toBe("es");
    expect(call({ referer: "https://elsewhere.test/en", cookie: "br_lang=es" })).toBe("es");
    expect(call({ cookie: "br_lang=en" })).toBe("en");
    expect(call({})).toBe("es");
  });
});
