/**
 * Customer-facing brand copy for Black Rococó.
 *
 * Everything a visitor reads on the homepage lives here so the wording can be
 * refined without touching layout code. Keep claims factual: before launch,
 * confirm every trust point and pillar describes what the studio really does.
 * Do not add ratings, client counts or years of experience unless they can be
 * shown (for example, a linked Google Business profile).
 */

import { cancellationPolicyText, CHANGE_POLICY, changePolicy } from "./policy-copy";
import type { Lang } from "./i18n";

export type Review = { name: string; text: string; service?: string; source?: string };

export const brand = {
  name: "Black Rococó",
  tagline: "Manicura rusa en Guadalajara",

  hero: {
    eyebrow: "Nail atelier · Guadalajara",
    titleStart: "Uñas impecables que",
    titleAccent: "duran semanas.",
    lede:
      "Manicura rusa en seco, cutícula perfecta y un esmaltado ultrafino que no se levanta. Atención con cita, una clienta a la vez, en un estudio privado.",
    primaryCta: "Reservar mi cita",
    secondaryCta: "Ver precios",
    badge: "Agenda en línea · reserva en 2 minutos",
  },

  // Short, verifiable practices. Confirm each one before launch.
  trust: [
    { icon: "shield", title: "Instrumental esterilizado", text: "Kit sellado y limas nuevas en cada cita." },
    { icon: "tag", title: "Precios claros", text: "Ves el total antes de confirmar. Sin sorpresas." },
    { icon: "calendar", title: "Cambios sin estrés", text: `Cancela en línea. ${CHANGE_POLICY}` },
    { icon: "chat", title: "Te respondemos por WhatsApp", text: "Recordatorio y dudas en el mismo chat." },
  ],

  services: {
    eyebrow: "Menú de servicios",
    title: "Elige tu servicio",
    lede: "Precio y duración a la vista. Cada servicio incluye diagnóstico, preparación de cutícula y acabado.",
    cta: "Ver todos y reservar",
    fallbackDescription: "Preparación meticulosa y un acabado pensado para durar.",
  },

  why: {
    eyebrow: "Por qué Black Rococó",
    titleStart: "El detalle es",
    titleAccent: "nuestro estándar.",
    pillars: [
      {
        title: "Higiene de clínica",
        text: "Instrumental esterilizado y limas de un solo uso en cada cita. Tu tranquilidad es la base de todo lo demás.",
      },
      {
        title: "Técnica rusa en seco",
        text: "Preparación con fresa de precisión que limpia la cutícula a fondo y permite un esmaltado más fino y duradero.",
      },
      {
        title: "Materiales profesionales",
        text: "Bases, geles y esmaltes elegidos por su acabado y su respeto a la uña natural.",
      },
      {
        title: "Diseño a tu medida",
        text: "Empezamos con una breve consulta: forma, largo y color pensados para tus manos y la ocasión.",
      },
    ],
  },

  portfolio: {
    eyebrow: "Portafolio",
    title: "Trabajo real, hecho en el estudio",
    lede: "Sin fotos de catálogo: cada imagen es de una clienta de Black Rococó.",
  },

  steps: {
    eyebrow: "Así de fácil",
    title: "Tu cita en tres pasos",
    items: [
      { title: "Elige servicio y horario", text: "Ves los horarios libres en tiempo real y el precio total." },
      { title: "Revisa el total y reserva", text: "Nombre y WhatsApp. Ves el total exacto y, si aplica, el anticipo antes de reservar." },
      { title: "Llega y relájate", text: "Tu cita se confirma al reservar, o al recibir el anticipo si aplica. Te enviamos un recordatorio." },
    ],
  },

  ritual: {
    eyebrow: "La experiencia",
    titleStart: "Más que un servicio.",
    titleAccent: "Un ritual.",
    lede: "Una hora pensada para pausar. Llegas, te escuchamos y te vas con unas manos que se notan.",
    steps: [
      { title: "Bienvenida", text: "Te recibimos a tiempo, sin esperas, en un espacio tranquilo." },
      { title: "Consulta", text: "Definimos juntas forma, largo, tono y diseño." },
      { title: "Precisión", text: "Preparación en seco y aplicación capa por capa." },
      { title: "Cuidado final", text: "Hidratación, revisión del acabado y recomendaciones." },
    ],
  },

  reviews: {
    eyebrow: "Clientas",
    title: "Lo que dicen de nosotras",
    // Paste real reviews only (for example, copied from Google with permission).
    // The section stays hidden while this list is empty.
    items: [] as Review[],
    googleCta: "Leer reseñas en Google",
  },

  faq: {
    eyebrow: "Antes de tu cita",
    title: "Preguntas frecuentes",
  },

  /** 1.18: the calmer home page. Title, subtitle and the studio text can be changed in Admin › Página de inicio. */
  home: {
    heroTitle: "Uñas impecables que duran semanas",
    heroSubtitle: "Manicura rusa en seco, gelish y pedicura spa en Guadalajara. Una clienta a la vez, solo con cita.",
    facts: ["Instrumental esterilizado en cada cita", "Ves el precio final antes de reservar", "Cancelas en línea"],
    menuTitle: "Servicios y precios",
    menuNote: "Toca un servicio para ver los horarios libres.",
    workTitle: "Nuestro trabajo",
    aboutTitle: "Un estudio pequeño, a propósito",
    aboutText:
      "Trabajamos con pocas citas al día para dedicarle a cada clienta el tiempo completo de su servicio. Antes de empezar definimos contigo forma, largo y tono, y usamos la técnica rusa en seco para un acabado limpio que dura.",
    aboutPoints: ["Instrumental esterilizado y limas nuevas en cada cita", "Técnica rusa en seco: cutícula limpia, esmalte más fino", "Manos y pies al mismo tiempo, con dos especialistas"],
    reviewsTitle: "Lo que dicen nuestras clientas",
    groupsTitle: "Eventos, empresas y regalos",
    groupsText: "Atendemos grupos para novias, despedidas y eventos de empresa, en el estudio. Escríbenos con la fecha y cuántas personas son, y te enviamos una propuesta.",
    groupsCta: "Pedir propuesta por WhatsApp",
    groupsMessage: "Hola, me interesa una propuesta para un grupo o evento. Fecha: … Personas: …",
    visitTitle: "Visítanos",
  },

  finalCta: {
    eyebrow: "Agenda limitada",
    titleStart: "Tu próxima manicura",
    titleAccent: "te está esperando.",
    lede: "Trabajamos con pocas citas al día para dedicarte el tiempo que mereces. Elige tu horario en línea en menos de dos minutos.",
    primary: "Reservar en línea",
    whatsapp: "Escríbenos por WhatsApp",
  },
} as const;

/** Questions people ask before booking. Built from live settings so policies stay accurate. */
/** `cancellationCutoffHours` is null when settings could not be read: the answer then omits the number. */
/** `deposit` is the salon's deposit line (see depositLine), null when it asks none, undefined when unknown. */
/** `together` is true when two or more specialists can work at once (manos y pies in parallel). */
export function faqItems(cancellationCutoffHours: number | null, deposit?: string | null, together = false, lang: Lang = "es") {
  if (lang === "en") return faqItemsEnglish(cancellationCutoffHours, deposit, together);
  const items = [
    {
      q: "¿Qué es la manicura rusa?",
      a: "Es una técnica en seco: la cutícula se limpia con fresas de precisión en lugar de remojar la mano. El esmalte queda más cerca de la piel, se ve más limpio y crece de forma más pareja.",
    },
    {
      q: "¿Cuánto dura el resultado?",
      a: "Depende de tu uña y tu rutina; en tu primera cita te decimos qué esperar y cómo cuidarla para que dure.",
    },
    ...(together
      ? [{
          q: "¿Puedo hacerme manos y pies en la misma visita?",
          a: "Sí. Dos especialistas trabajan al mismo tiempo, una en manos y otra en pies, así que tu visita dura lo que tarda el servicio más largo, no la suma. Al reservar solo ves horarios en los que ambas están libres.",
        }]
      : []),
    {
      q: "¿Puedo cancelar o cambiar mi cita?",
      a: `${cancellationCutoffHours === null ? "El plazo para cancelar en línea aparece en tu reserva." : cancellationPolicyText(cancellationCutoffHours)} Cancela desde “Mi cita” o con el enlace de tu confirmación. ${CHANGE_POLICY}`,
    },
    {
      q: "¿Tengo que dejar anticipo?",
      a: deposit
        ? `${deposit} Ves el monto exacto y el plazo para pagarlo antes de reservar. Tu cita queda confirmada cuando lo recibimos, y el anticipo se queda para tus próximas citas.`
        : deposit === null
          ? "No pedimos anticipo: reservas en línea y pagas tu servicio en el estudio."
          : "Si tu cita lo requiere, ves el monto y el plazo para pagarlo antes de reservar. El anticipo se queda para tus próximas citas.",
    },
    {
      q: "¿Necesito crear una cuenta?",
      a: "No. Puedes reservar como invitada. Con tu cuenta ves tu próxima cita y tu historial, y reservas de nuevo en un toque.",
    },
  ];
  return items;
}

/** 1.20: the same questions for the English pages. */
function faqItemsEnglish(cancellationCutoffHours: number | null, deposit?: string | null, together = false) {
  return [
    {
      q: "What is a Russian manicure?",
      a: "It's a dry technique: the cuticle is cleaned with precision drill bits instead of soaking your hand. The polish sits closer to the skin, looks cleaner and grows out more evenly.",
    },
    {
      q: "How long does it last?",
      a: "It depends on your nails and your routine; at your first visit we tell you what to expect and how to care for them so they last.",
    },
    ...(together
      ? [{
          q: "Can I get hands and feet done in the same visit?",
          a: "Yes. Two specialists work at the same time, one on your hands and one on your feet, so your visit takes as long as the longest service, not the sum. When you book, you only see times when both are free.",
        }]
      : []),
    {
      q: "Can I cancel or change my appointment?",
      a: `${cancellationCutoffHours === null ? "The deadline to cancel online is shown in your booking." : cancellationPolicyText(cancellationCutoffHours, "en")} Cancel from “My appointment” or with the link in your confirmation. ${changePolicy("en")}`,
    },
    {
      q: "Do I need to pay a deposit?",
      a: deposit
        ? `${deposit} You see the exact amount and the deadline to pay it before you book. Your appointment is confirmed when we receive it, and the deposit stays on file for your next visits.`
        : deposit === null
          ? "We don't ask for a deposit: book online and pay for your service at the studio."
          : "If your appointment needs one, you see the amount and the deadline before you book. The deposit stays on file for your next visits.",
    },
    {
      q: "Do I need to create an account?",
      a: "No. You can book as a guest with your name and WhatsApp number.",
    },
    {
      q: "Can I book in English?",
      a: "Yes. Book on this page in English and your confirmation and reminder come in English too. For anything else, message us on WhatsApp.",
    },
  ];
}

/** Public Google reviews link: Configuración first, then SALON_GOOGLE_REVIEWS_URL. Server-side only. */
export function googleReviewsUrl(settings?: { googleReviewsUrl?: string | null } | null) {
  const value = settings?.googleReviewsUrl?.trim() || process.env.SALON_GOOGLE_REVIEWS_URL?.trim() || "";
  return /^https:\/\//.test(value) ? value : "";
}

/** The Google place id inside a Maps or reviews link ("place_id:ChIJ…" or "placeid=ChIJ…"), if any. */
export function googlePlaceId(url: string) {
  const match = /place_?id[:=]([A-Za-z0-9_-]{10,})/i.exec(decodeURIComponent(url || ""));
  return match ? match[1] : null;
}

/** "Write a review on Google": straight to the review form when the link names the place. */
export function googleWriteReviewUrl(url: string) {
  const placeId = googlePlaceId(url);
  return placeId ? `https://search.google.com/local/writereview?placeid=${encodeURIComponent(placeId)}` : url;
}
