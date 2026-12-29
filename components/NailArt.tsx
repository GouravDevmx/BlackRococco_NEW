/**
 * Drawn artwork used until the studio uploads its own photos. It shows the
 * product (lacquered almond nails with a clean cuticle line) instead of a
 * generic placeholder, and is replaced automatically by real gallery images.
 */

const SHADES = [
  { name: "Porcelana", from: "#F6EEE7", to: "#E7D7CB" },
  { name: "Nude rosado", from: "#E9CFC2", to: "#C99C8C" },
  { name: "Laca vino", from: "#8E2B3C", to: "#4E1220" },
  { name: "Noir", from: "#3A3633", to: "#0F0E0D" },
  { name: "Champaña", from: "#EADBC0", to: "#C2A275" },
] as const;

// An almond nail, 60 wide x 150 tall, tip at the top.
const NAIL = "M30 2 C47 2 58 30 58 70 L58 128 C58 140 48 148 30 148 C12 148 2 140 2 128 L2 70 C2 30 13 2 30 2 Z";

function Nail({ shade, x, y, rotate, id }: { shade: (typeof SHADES)[number]; x: number; y: number; rotate: number; id: string }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${rotate} 30 150)`}>
      <defs>
        <linearGradient id={`${id}-fill`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={shade.from} />
          <stop offset="1" stopColor={shade.to} />
        </linearGradient>
        <linearGradient id={`${id}-gloss`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#fff" stopOpacity="0" />
          <stop offset="0.5" stopColor="#fff" stopOpacity="0.55" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
      </defs>
      {/* soft shadow under the tip */}
      <ellipse cx="30" cy="152" rx="26" ry="5" fill="#5a3a2a" opacity="0.10" />
      <path d={NAIL} fill={`url(#${id}-fill)`} />
      {/* clean cuticle line: the Russian manicure signature */}
      <path d="M4 128 C4 141 14 146 30 146 C46 146 56 141 56 128" fill="none" stroke="#B8955A" strokeWidth="1.4" opacity="0.9" />
      <path d="M14 22 C10 40 10 70 12 100" fill="none" stroke={`url(#${id}-gloss)`} strokeWidth="7" strokeLinecap="round" opacity="0.8" />
    </g>
  );
}

export function HeroNailArt({ className = "" }: { className?: string }) {
  return (
    <svg className={`nail-art ${className}`} viewBox="0 0 480 600" role="img" aria-label="Uñas con acabado de manicura rusa en cinco tonos">
      <defs>
        <radialGradient id="hero-bg" cx="50%" cy="38%" r="70%">
          <stop offset="0" stopColor="#FFFDFB" />
          <stop offset="0.6" stopColor="#F3E9E1" />
          <stop offset="1" stopColor="#E6D6CB" />
        </radialGradient>
      </defs>
      <rect width="480" height="600" fill="url(#hero-bg)" />
      <circle cx="240" cy="250" r="168" fill="none" stroke="#B8955A" strokeOpacity="0.35" />
      <circle cx="240" cy="250" r="190" fill="none" stroke="#B8955A" strokeOpacity="0.15" />
      {/* five lacquered tips fanned like a colour palette */}
      <g transform="translate(0 40)">
        <Nail shade={SHADES[0]} x={92} y={196} rotate={-30} id="n0" />
        <Nail shade={SHADES[1]} x={146} y={150} rotate={-14} id="n1" />
        <Nail shade={SHADES[2]} x={210} y={132} rotate={0} id="n2" />
        <Nail shade={SHADES[3]} x={274} y={150} rotate={14} id="n3" />
        <Nail shade={SHADES[4]} x={328} y={196} rotate={30} id="n4" />
      </g>
      <g fill="#B8955A">
        <path d="M392 96 l4 12 l12 4 l-12 4 l-4 12 l-4 -12 l-12 -4 l12 -4 Z" opacity="0.8" />
        <path d="M86 470 l3 8 l8 3 l-8 3 l-3 8 l-3 -8 l-8 -3 l8 -3 Z" opacity="0.6" />
      </g>
    </svg>
  );
}

/** A single nail on a soft card, tinted per service so the menu reads at a glance. */
export function ServiceSwatch({ index, label, uid }: { index: number; label: string; uid?: string }) {
  const shade = SHADES[index % SHADES.length];
  const id = `sw${uid ?? index}`;
  // An empty label means the drawing is decoration next to the service's name.
  const a11y = label ? { role: "img", "aria-label": label } : { "aria-hidden": true as const };
  return (
    <svg className="nail-art" viewBox="0 0 240 180" {...a11y} preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id={`${id}-bg`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#FBF7F3" />
          <stop offset="1" stopColor="#EFE4DB" />
        </linearGradient>
      </defs>
      <rect width="240" height="180" fill={`url(#${id}-bg)`} />
      <circle cx="120" cy="96" r="62" fill="none" stroke="#B8955A" strokeOpacity="0.3" />
      <g transform="translate(90 24) scale(0.82)">
        <Nail shade={shade} x={6} y={0} rotate={0} id={id} />
      </g>
    </svg>
  );
}
