/**
 * 1.25: the picture of a service until the studio uploads its own photo: three lacquered nails in
 * the same light as the first screen, chosen by what the service is (its name, in either language).
 * A real photo always replaces it.
 */
const LOOKS = ["wine", "gel", "design", "noir", "spa", "acrylic"] as const;

export function serviceLook(name: string, index = 0) {
  const feet = /pedi|\bpies?\b|foot|feet|toe/i.test(name);
  const gel = /gel/i.test(name);
  if (feet) return gel ? "pedigel" : "pedi";
  if (/acr[ií]l|acryl|relleno|refill|escult|sculpt|extensi/i.test(name)) return "acrylic";
  if (/dise|design|nail art|franc|french|baby/i.test(name)) return "design";
  if (/\brus|russian/i.test(name)) return gel ? "noir" : "wine";
  if (/spa|paraf|classic|cl[aá]sica/i.test(name)) return "spa";
  if (gel) return "gel";
  return LOOKS[index % LOOKS.length];
}

const SETS = ["gelish", "spa", "bridal"] as const;
export function packageLook(name: string, index = 0) {
  return /novia|brid|boda|wedding/i.test(name) ? "bridal" : /spa|parafina|relax/i.test(name) ? "spa" : /gel/i.test(name) ? "gelish" : SETS[index % SETS.length];
}

/** Decoration next to the service's name, so it has no alternative text of its own. */
export function ServiceArt({ name, index = 0, pack = false, eager = false }: { name: string; index?: number; pack?: boolean; eager?: boolean }) {
  return <img className="nail-art" src={pack ? `/scene/pk-${packageLook(name, index)}.webp` : `/scene/sv-${serviceLook(name, index)}.webp`} alt="" width={960} height={pack ? 720 : 600} loading={eager ? "eager" : "lazy"} decoding="async" />;
}
