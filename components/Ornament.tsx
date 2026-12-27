/**
 * The studio's signature flourish: two mirrored rococo scrolls around a small diamond, in gold.
 * Decorative only (hidden from screen readers).
 */
export function Ornament({ className = "" }: { className?: string }) {
  const scroll = "M104 12 C 92 12, 88 5, 78 5 C 70 5, 66 11, 70 15 C 73 18, 78 16, 77 12.5 M77 12.5 C 76 9.5, 71 9.5, 70.5 12 M78 5 C 60 5, 44 15, 22 12 C 14 11, 8 9, 2 12";
  return (
    <svg className={`ornament ${className}`} viewBox="0 0 240 24" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round">
        <path d={scroll} />
        <path d={scroll} transform="translate(240 0) scale(-1 1)" />
      </g>
      <path d="M120 5 L126 12 L120 19 L114 12 Z" fill="currentColor" />
      <circle cx="108" cy="12" r="1.4" fill="currentColor" />
      <circle cx="132" cy="12" r="1.4" fill="currentColor" />
    </svg>
  );
}

/** Corner flourish for framed images (rotate per corner with CSS). */
export function CornerFlourish({ className = "" }: { className?: string }) {
  return (
    <svg className={`corner-flourish ${className}`} viewBox="0 0 60 60" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round">
        <path d="M4 56 L4 22 C4 12, 12 4, 22 4 L56 4" />
        <path d="M10 50 L10 26 C10 17, 17 10, 26 10 L50 10" opacity="0.55" />
        <path d="M22 4 C 22 14, 14 22, 4 22" />
        <path d="M30 4 C 30 10, 36 14, 40 11 C 43 9, 41 5, 38 6" />
        <path d="M4 30 C 10 30, 14 36, 11 40 C 9 43, 5 41, 6 38" />
      </g>
      <circle cx="16" cy="16" r="2" fill="currentColor" />
    </svg>
  );
}
