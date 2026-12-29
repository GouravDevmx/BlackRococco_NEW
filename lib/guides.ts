import { guidesEnglish } from "./guides-en";
/**
 * 1.19: short guides that answer what people search before booking ("¿qué es la manicura
 * rusa?", "gelish o acrílico", "cómo cuidar el gelish"). General, accurate advice: nothing here
 * promises a service the menu doesn't list; each guide links to the services that match it.
 */
export type GuideSection = { heading: string; paragraphs: string[]; list?: string[] };
export type Guide = {
  slug: string;
  title: string;
  /** Meta description and the line under the title on the guides page (≤ 160 characters). */
  description: string;
  intro: string;
  sections: GuideSection[];
  faq: { q: string; a: string }[];
  /** Words that find the matching services on the menu (lower case, without accents). */
  serviceWords: string[];
  published: string;
  updated: string;
};

export const guides: Guide[] = [
  {
    slug: "que-es-la-manicura-rusa",
    title: "¿Qué es la manicura rusa?",
    description: "Qué es la manicura rusa en seco, cómo se hace, cuánto dura y en qué se diferencia de una manicura tradicional.",
    intro:
      "La manicura rusa es una técnica en seco: la cutícula se limpia con un torno y fresas de precisión, sin remojar las manos. El resultado es una línea de cutícula muy limpia y un esmalte que queda pegado a la piel, así que la uña crece más pareja y el trabajo luce bien por más tiempo.",
    sections: [
      {
        heading: "Cómo se hace",
        paragraphs: [
          "Primero se da forma a la uña. Después, con el torno a baja velocidad, se levanta la cutícula y se retira la piel muerta de los lados; si hace falta, se termina con tijera o alicate. Al final se aplica la base, el color y el sellador, muy cerca de la cutícula.",
          "Como no se remoja, la uña no se hincha con el agua y el esmalte se adhiere mejor.",
        ],
      },
      {
        heading: "Diferencias con la manicura tradicional",
        paragraphs: ["En la tradicional las manos se remojan y la cutícula se empuja y se corta. En la rusa:"],
        list: [
          "no hay remojo, la piel se trabaja en seco;",
          "la limpieza es más profunda y precisa, sobre todo en los lados;",
          "el color se aplica más cerca de la cutícula, por eso el crecimiento se nota menos;",
          "se combina casi siempre con gelish para que dure semanas.",
        ],
      },
      {
        heading: "¿Duele? ¿Es segura?",
        paragraphs: [
          "Hecha por una especialista capacitada y con instrumental esterilizado, no debe doler ni sangrar. Si sientes calor o molestia, dilo en ese momento: se ajusta la velocidad o la fresa.",
          "No se recomienda sobre piel lastimada o con infección; en ese caso es mejor esperar a que sane.",
        ],
      },
      {
        heading: "Cuánto dura",
        paragraphs: [
          "Con gelish, entre tres y cuatro semanas, según qué tan rápido crecen tus uñas. A partir de la tercera semana conviene agendar mantenimiento.",
        ],
      },
    ],
    faq: [
      { q: "¿Cada cuánto me hago la manicura rusa?", a: "Cada tres o cuatro semanas. Antes de eso la cutícula todavía se ve limpia; después, el crecimiento empieza a notarse." },
      { q: "¿Sirve si tengo las uñas débiles?", a: "Sí. La limpieza en seco no las debilita; si además quieres reforzarlas, pregunta por una base niveladora debajo del color." },
      { q: "¿Puedo hacerla sin color?", a: "Sí. Puedes pedir solo la limpieza y la forma, con un acabado natural." },
    ],
    serviceWords: ["rusa"],
    published: "2026-12-28",
    updated: "2026-12-28",
  },
  {
    slug: "gelish-acrilico-o-rubber",
    title: "Gelish, acrílico o rubber: ¿cuál te conviene?",
    description: "Diferencias entre gelish, uñas acrílicas y base rubber: cuánto duran, para quién es cada una y cómo se retiran.",
    intro:
      "Las tres se ven impecables, pero no hacen lo mismo. El gelish es color sobre tu uña natural; el acrílico construye largo y forma; la base rubber refuerza la uña natural sin alargarla. Elegir bien depende de cómo están tus uñas y de lo que quieres lograr.",
    sections: [
      {
        heading: "Gelish",
        paragraphs: [
          "Es un esmalte en gel que se seca bajo una lámpara. Queda delgado, brillante y sin rayones durante dos o tres semanas.",
          "Conviene si tus uñas están sanas y te gusta su largo. Se retira limándolo o con un removedor; no se debe despegar, porque arranca capas de la uña.",
        ],
      },
      {
        heading: "Acrílico",
        paragraphs: [
          "Se forma con un polvo y un líquido que endurecen al aire. Permite alargar y dar la forma que quieras (almendra, cuadrada, stiletto) y es muy resistente.",
          "Necesita relleno cada dos o tres semanas, cuando la uña crece. El retiro debe hacerlo una especialista.",
        ],
      },
      {
        heading: "Base rubber",
        paragraphs: [
          "Es un gel más grueso y flexible que nivela la uña y la protege mientras crece. Se usa sola, con un tono natural, o debajo del color.",
          "Es buena opción si tus uñas se quiebran o se doblan y quieres dejarlas crecer sin extensiones.",
        ],
      },
      {
        heading: "En resumen",
        paragraphs: [],
        list: [
          "Uñas sanas y largo natural: gelish.",
          "Más largo o una forma especial: acrílico.",
          "Uñas débiles que quieres fortalecer: base rubber.",
        ],
      },
    ],
    faq: [
      { q: "¿Qué dura más, el gelish o el acrílico?", a: "El acrílico, porque es más grueso; el gelish dura dos o tres semanas. En los dos casos el crecimiento de la uña marca cuándo volver." },
      { q: "¿El gelish daña las uñas?", a: "Aplicado y retirado correctamente, no. El daño suele venir de despegarlo en casa o de limar de más." },
      { q: "¿Puedo pasar de acrílico a gelish?", a: "Sí. Se retira el acrílico con cuidado y, si la uña quedó delgada, una base niveladora ayuda mientras crece." },
    ],
    serviceWords: ["gelish", "acrilic", "rubber", "relleno"],
    published: "2026-12-28",
    updated: "2026-12-28",
  },
  {
    slug: "como-cuidar-tu-manicura",
    title: "Cómo hacer que tu manicura dure más",
    description: "Consejos sencillos para que tu gelish o tus uñas acrílicas luzcan más tiempo: aceite de cutícula, guantes, mantenimiento y qué evitar.",
    intro:
      "Una buena aplicación es la mitad del resultado; la otra mitad son los días siguientes. Con unos cuantos hábitos tu manicura llega impecable a la tercera semana.",
    sections: [
      {
        heading: "Todos los días",
        paragraphs: [],
        list: [
          "Pon aceite de cutícula una vez al día: mantiene la piel flexible y el gel no se levanta en los bordes.",
          "Usa guantes para lavar trastes y limpiar; el agua caliente y los químicos son lo que más desgasta.",
          "Hidrata las manos, sobre todo después de lavarlas.",
        ],
      },
      {
        heading: "Lo que conviene evitar",
        paragraphs: [],
        list: [
          "Usar las uñas como herramienta: para abrir latas, raspar o despegar etiquetas.",
          "Despegar el gel o el acrílico cuando se levanta: lleva capas de tu uña con él.",
          "Limar la superficie en casa: deja el gel delgado y frágil.",
        ],
      },
      {
        heading: "Si algo se levanta",
        paragraphs: [
          "Agenda antes de tu próxima cita. Debajo de una orilla levantada se junta humedad, y eso es lo que debilita la uña. Un arreglo a tiempo es rápido.",
        ],
      },
      {
        heading: "Cada cuánto volver",
        paragraphs: [
          "Entre la tercera y la cuarta semana para gelish y manicura rusa, y cada dos o tres semanas para el relleno de acrílico. Agendar con tiempo te asegura el horario que prefieres.",
        ],
      },
    ],
    faq: [
      { q: "¿Puedo ir a la alberca o al mar con gelish?", a: "Sí. Sécate bien las manos al salir y pon aceite de cutícula esa noche." },
      { q: "¿Qué hago si se me rompe una uña?", a: "Escríbenos: se puede reparar sin rehacer toda la manicura." },
      { q: "¿El retiro lo puedo hacer en casa?", a: "Es mejor que lo haga una especialista. Mal hecho, adelgaza la uña y tarda semanas en recuperarse." },
    ],
    serviceWords: ["gelish", "rusa", "relleno", "retiro"],
    published: "2026-12-28",
    updated: "2026-12-28",
  },
];

export function guideBySlug(slug: string) {
  return guides.find((guide) => guide.slug === slug) ?? null;
}

const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Services on the menu that a guide is about (by name), at most `limit`. */
export function servicesForGuide<T extends { name: string }>(guide: Guide, services: T[], limit = 4) {
  return services.filter((service) => guide.serviceWords.some((word) => fold(service.name).includes(word))).slice(0, limit);
}

/** Guides about a service (by its name), for "Lee también" on service pages. */
export function guidesForService(name: string) {
  const folded = fold(name);
  return guides.filter((guide) => guide.serviceWords.some((word) => folded.includes(word)));
}

/** 1.20: the text of a guide in the page's language (Spanish when there is no English). */
export function guideText(guide: Guide, lang: "es" | "en") {
  const english = lang === "en" ? guidesEnglish[guide.slug] : undefined;
  return english ?? { title: guide.title, description: guide.description, intro: guide.intro, sections: guide.sections, faq: guide.faq };
}
