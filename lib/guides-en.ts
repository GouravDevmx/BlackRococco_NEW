import type { GuideSection } from "./guides";

/** 1.20: the guides in English, by slug (same structure as the Spanish ones). */
export type GuideEnglish = { title: string; description: string; intro: string; sections: GuideSection[]; faq: { q: string; a: string }[] };

export const guidesEnglish: Record<string, GuideEnglish> = {
  "que-es-la-manicura-rusa": {
    title: "What is a Russian manicure?",
    description: "What a Russian dry manicure is, how it's done, how long it lasts and how it differs from a traditional manicure.",
    intro:
      "A Russian manicure is a dry technique: the cuticle is cleaned with an e-file and precision bits, without soaking your hands. The result is a very clean cuticle line and polish that sits right against the skin, so the nail grows out more evenly and the work looks good for longer.",
    sections: [
      {
        heading: "How it's done",
        paragraphs: [
          "First the nail is shaped. Then, with the e-file at low speed, the cuticle is lifted and the dead skin on the sides is removed; if needed, it's finished with scissors or nippers. Finally the base, colour and top coat are applied very close to the cuticle.",
          "Because there's no soaking, the nail doesn't swell with water and the polish bonds better.",
        ],
      },
      {
        heading: "How it differs from a traditional manicure",
        paragraphs: ["In a traditional manicure your hands are soaked and the cuticle is pushed back and cut. In a Russian manicure:"],
        list: [
          "there's no soaking; the skin is worked dry;",
          "the cleaning is deeper and more precise, especially on the sides;",
          "colour is applied closer to the cuticle, so regrowth shows less;",
          "it's almost always paired with gel polish so it lasts for weeks.",
        ],
      },
      {
        heading: "Does it hurt? Is it safe?",
        paragraphs: [
          "Done by a trained specialist with sterilized tools, it shouldn't hurt or bleed. If you feel heat or discomfort, say so right away: the speed or the bit is adjusted.",
          "It isn't recommended on injured or infected skin; in that case it's better to wait until it heals.",
        ],
      },
      {
        heading: "How long it lasts",
        paragraphs: ["With gel polish, three to four weeks, depending on how fast your nails grow. From the third week on, it's a good time to book a refresh."],
      },
    ],
    faq: [
      { q: "How often should I get a Russian manicure?", a: "Every three or four weeks. Before that the cuticle still looks clean; after that, regrowth starts to show." },
      { q: "Does it work if my nails are weak?", a: "Yes. Dry cleaning doesn't weaken them; if you also want to strengthen them, ask for a levelling base under the colour." },
      { q: "Can I have it without colour?", a: "Yes. You can ask for just the cleaning and shaping, with a natural finish." },
    ],
  },
  "gelish-acrilico-o-rubber": {
    title: "Gel polish, acrylic or rubber base: which one is right for you?",
    description: "The differences between gel polish, acrylic nails and rubber base: how long they last, who each one suits and how they're removed.",
    intro:
      "All three look flawless, but they don't do the same thing. Gel polish is colour on your natural nail; acrylic builds length and shape; rubber base strengthens the natural nail without lengthening it. The right choice depends on your nails and what you want.",
    sections: [
      {
        heading: "Gel polish",
        paragraphs: [
          "A gel polish that cures under a lamp. It stays thin, glossy and scratch-free for two or three weeks.",
          "It suits you if your nails are healthy and you like their length. It's removed by filing or with a remover; it shouldn't be peeled off, because that pulls away layers of the nail.",
        ],
      },
      {
        heading: "Acrylic",
        paragraphs: [
          "It's made from a powder and a liquid that harden in the air. It lets you add length and any shape you like (almond, square, stiletto) and it's very strong.",
          "It needs a fill every two or three weeks as the nail grows. Removal should be done by a specialist.",
        ],
      },
      {
        heading: "Rubber base",
        paragraphs: [
          "A thicker, flexible gel that levels the nail and protects it as it grows. It's worn alone, in a natural shade, or under colour.",
          "It's a good option if your nails break or bend and you want to grow them without extensions.",
        ],
      },
      {
        heading: "In short",
        paragraphs: [],
        list: ["Healthy nails, natural length: gel polish.", "More length or a special shape: acrylic.", "Weak nails you want to strengthen: rubber base."],
      },
    ],
    faq: [
      { q: "Which lasts longer, gel polish or acrylic?", a: "Acrylic, because it's thicker; gel polish lasts two or three weeks. In both cases, nail growth tells you when to come back." },
      { q: "Does gel polish damage nails?", a: "Not when it's applied and removed correctly. Damage usually comes from peeling it off at home or over-filing." },
      { q: "Can I switch from acrylic to gel polish?", a: "Yes. The acrylic is removed carefully and, if the nail is left thin, a levelling base helps while it grows." },
    ],
  },
  "como-cuidar-tu-manicura": {
    title: "How to make your manicure last longer",
    description: "Simple tips to keep your gel polish or acrylic nails looking good for longer: cuticle oil, gloves, upkeep and what to avoid.",
    intro: "A good application is half the result; the other half is the days that follow. With a few habits your manicure still looks flawless in week three.",
    sections: [
      {
        heading: "Every day",
        paragraphs: [],
        list: [
          "Apply cuticle oil once a day: it keeps the skin supple and stops the gel lifting at the edges.",
          "Wear gloves to wash dishes and clean; hot water and chemicals wear it down the most.",
          "Moisturize your hands, especially after washing them.",
        ],
      },
      {
        heading: "What to avoid",
        paragraphs: [],
        list: [
          "Using your nails as tools: to open cans, scrape or peel labels.",
          "Peeling off gel or acrylic when it lifts: it takes layers of your nail with it.",
          "Filing the surface at home: it leaves the gel thin and fragile.",
        ],
      },
      {
        heading: "If something lifts",
        paragraphs: ["Book in before your next appointment. Moisture collects under a lifted edge, and that's what weakens the nail. A timely fix is quick."],
      },
      {
        heading: "How often to come back",
        paragraphs: ["Between the third and fourth week for gel polish and Russian manicures, and every two or three weeks for acrylic fills. Booking ahead secures the time you prefer."],
      },
    ],
    faq: [
      { q: "Can I go to the pool or the beach with gel polish?", a: "Yes. Dry your hands well afterwards and apply cuticle oil that night." },
      { q: "What if a nail breaks?", a: "Message us: it can be repaired without redoing the whole manicure." },
      { q: "Can I remove it at home?", a: "It's better to have a specialist do it. Done badly, it thins the nail and takes weeks to recover." },
    ],
  },
};
