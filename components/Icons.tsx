/** Thin-line icons drawn for the brand (1.5px stroke, currentColor). */

type IconName = "shield" | "tag" | "calendar" | "chat" | "sparkle" | "clock" | "pin" | "heart" | "lock" | "check" | "arrow" | "star" | "eye" | "eyeOff" | "hand" | "foot" | "gift" | "tree" | "firework" | "cake";

const PATHS: Record<IconName, React.ReactNode> = {
  shield: <><path d="M12 3 4.5 6v5.5c0 4.6 3.1 8.2 7.5 9.5 4.4-1.3 7.5-4.9 7.5-9.5V6L12 3Z" /><path d="m8.8 12 2.2 2.2 4.2-4.4" /></>,
  tag: <><path d="M3.5 12.2V4.5a1 1 0 0 1 1-1h7.7l8.3 8.3a1 1 0 0 1 0 1.4l-7.3 7.3a1 1 0 0 1-1.4 0l-8.3-8.3Z" /><circle cx="8" cy="8" r="1.4" /></>,
  calendar: <><rect x="3.5" y="5" width="17" height="15.5" rx="1.5" /><path d="M3.5 9.5h17M8 3v4M16 3v4" /><path d="m9.3 14.6 1.8 1.8 3.6-3.6" /></>,
  chat: <><path d="M20.5 11.6c0 4.3-3.8 7.7-8.5 7.7-1.2 0-2.3-.2-3.3-.6L4 20l1.1-3.7c-1-1.3-1.6-2.9-1.6-4.7C3.5 7.3 7.3 3.9 12 3.9s8.5 3.4 8.5 7.7Z" /></>,
  sparkle: <><path d="M12 3.5 13.9 10l6.6 2-6.6 2L12 20.5 10.1 14l-6.6-2 6.6-2L12 3.5Z" /></>,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
  pin: <><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11Z" /><circle cx="12" cy="10" r="2.3" /></>,
  heart: <><path d="M12 19.5s-7.5-4.4-7.5-10A4.2 4.2 0 0 1 12 7a4.2 4.2 0 0 1 7.5 2.5c0 5.6-7.5 10-7.5 10Z" /></>,
  lock: <><rect x="5" y="10.5" width="14" height="10" rx="1.5" /><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" /></>,
  check: <><path d="m5 12.5 4.5 4.5L19 7.5" /></>,
  arrow: <><path d="M4.5 12h15M13.5 6l6 6-6 6" /></>,
  star: <><path d="m12 3.8 2.5 5.2 5.7.8-4.1 4 1 5.6L12 16.7l-5.1 2.7 1-5.6-4.1-4 5.7-.8L12 3.8Z" /></>,
  eye: <><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" /><circle cx="12" cy="12" r="3" /></>,
  eyeOff: <><path d="M10.6 5.6c.5-.1.9-.1 1.4-.1 6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-2.4 3.2M6.4 6.9C3.9 8.6 2.5 12 2.5 12S6 18.5 12 18.5c1.9 0 3.5-.6 4.9-1.5" /><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2M3.5 3.5l17 17" /></>,
  hand: <><path d="M8 13V6.2a1.4 1.4 0 0 1 2.8 0V11M10.8 11V4.4a1.4 1.4 0 0 1 2.8 0V11M13.6 11V5.6a1.4 1.4 0 0 1 2.8 0V12M16.4 12V8.4a1.4 1.4 0 0 1 2.8 0v5.8c0 3.9-2.6 6.8-6.3 6.8-2.7 0-4.3-1.1-5.6-3.3l-2.9-4.8a1.4 1.4 0 0 1 2.3-1.6L8 13.2" /></>,
  foot: <><path d="M8.2 21c-1.9 0-3-1.4-2.7-3.2.3-1.7 1.3-2.8 1.3-4.8 0-1.7-.6-2.7-.4-4.3C6.7 6.6 8.3 5.5 10 5.5c3 0 4.8 2.3 4.8 5 0 3.4-2.6 4.4-3.3 7.2C11 19.7 10.2 21 8.2 21Z" /><circle cx="7.6" cy="3.5" r="1.1" /><circle cx="11.4" cy="2.9" r=".9" /><circle cx="14.4" cy="4.1" r=".8" /><circle cx="16.6" cy="6.2" r=".8" /><circle cx="17.9" cy="8.7" r=".7" /></>,
  tree: <><path d="M12 3 7.5 9h2.3L6 14h3L4.5 19.5h15L15 14h3l-3.8-5h2.3L12 3ZM12 19.5V22" /></>,
  firework: <><path d="M12 3v4.5M12 16.5V21M3 12h4.500M16.500 12H21M5.600 5.600l3.200 3.200M15.200 15.200l3.200 3.200M18.400 5.600l-3.200 3.200M8.800 15.200l-3.200 3.200" /><circle cx="12" cy="12" r="1.200" /></>,
  cake: <><path d="M4 20.500v-7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v7ZM3 20.500h18M4 15.500c1.300 1.300 2.700 1.300 4 0 1.300 1.300 2.700 1.300 4 0 1.300 1.300 2.700 1.300 4 0 1.300 1.300 2.700 1.300 4 0M12 11.500V8M12 5.500c.9-.8.9-1.700 0-2.700-.9 1-.9 1.900 0 2.700Z" /></>,
  gift: <><rect x="4" y="10.5" width="16" height="10" rx="1.2" /><path d="M3 7.5h18v3H3zM12 7.5v13M12 7.5S10.8 3.5 8.5 3.5a2 2 0 0 0 0 4H12Zm0 0s1.2-4 3.5-4a2 2 0 0 1 0 4H12Z" /></>,
};

export function Icon({ name, className = "icon" }: { name: IconName; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PATHS[name]}
    </svg>
  );
}

export type { IconName };
