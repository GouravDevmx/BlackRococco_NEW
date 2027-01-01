"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

/**
 * 1.29 (GS, 1 Jan): how the client side moves. Everything here is decoration on top of pages that
 * already work: without JavaScript, or when a visitor asks her device for less movement, nothing moves.
 */
export const stillness = () => typeof window === "undefined" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A light tap in the hand. Android only: iPhone browsers do not offer vibration to web pages. */
export function tick(ms = 8) {
  if (stillness()) return;
  try { navigator.vibrate?.(ms); } catch { /* not allowed here */ }
}

/** The price rolls to its new value digit by digit; at rest it is plain text. */
export function RollNumber({ value }: { value: string }) {
  const [shown, setShown] = useState({ now: value, was: value });
  if (shown.now !== value) setShown({ now: value, was: shown.now });
  const rolling = shown.now !== shown.was;
  useEffect(() => {
    if (!rolling) return;
    const timer = window.setTimeout(() => setShown((current) => ({ now: current.now, was: current.now })), 620);
    return () => window.clearTimeout(timer);
  }, [rolling, shown.now]);
  if (!rolling) return <span className="roll">{shown.now}</span>;
  const amount = (text: string) => Number(text.replace(/[^\d.]/g, "")) || 0;
  const up = amount(shown.now) >= amount(shown.was);
  const chars = [...shown.now];
  const old = [...shown.was.padStart(chars.length, " ").slice(-chars.length)];
  return (
    <span className={`roll rolling ${up ? "up" : "down"}`}>
      {chars.map((char, index) => (
        <span key={`${shown.now}-${index}`} className={char === old[index] ? undefined : "roll-c"} data-was={old[index]} style={{ "--i": chars.length - index } as React.CSSProperties}><i>{char}</i></span>
      ))}
    </span>
  );
}

/**
 * One pill behind a row of tabs or days. When another one is chosen it stretches towards it and
 * closes up, like a drop, instead of one button going dark and another going light.
 */
export function GlidePill({ active }: { active: string }) {
  const pill = useRef<HTMLSpanElement>(null);
  const last = useRef<{ x: number; y: number; w: number; h: number } | null>(null);
  useLayoutEffect(() => {
    const element = pill.current;
    const row = element?.parentElement;
    if (!element || !row) return;
    const place = (move: boolean) => {
      const target = row.querySelector<HTMLElement>(':scope > [aria-selected="true"], :scope > [aria-pressed="true"]');
      if (!target || !target.offsetWidth) { element.style.opacity = "0"; row.classList.remove("gliding"); last.current = null; return; }
      const next = { x: target.offsetLeft, y: target.offsetTop, w: target.offsetWidth, h: target.offsetHeight };
      const from = last.current;
      last.current = next;
      const at = (box: typeof next) => ({ transform: `translate(${box.x}px, ${box.y}px)`, width: `${box.w}px`, height: `${box.h}px` });
      Object.assign(element.style, at(next), { opacity: "1" });
      row.classList.add("gliding");
      if (!move || !from || from.y !== next.y || (from.x === next.x && from.w === next.w) || stillness() || !element.animate) return;
      const left = Math.min(from.x, next.x);
      const reach = Math.max(from.x + from.w, next.x + next.w) - left;
      element.animate([
        at(from),
        { ...at({ x: left, y: next.y + next.h * 0.06, w: reach, h: next.h * 0.88 }), offset: 0.42 },
        at(next),
      ], { duration: 420, easing: "cubic-bezier(0.3, 0.7, 0.2, 1)" });
    };
    place(true);
    const watcher = new ResizeObserver(() => place(false));
    watcher.observe(row);
    for (const item of row.children) if (item !== element) watcher.observe(item);
    return () => watcher.disconnect();
  }, [active]);
  return <span className="glide" ref={pill} aria-hidden="true" />;
}

type Transitions = Document & { startViewTransition?: (update: () => void) => { finished: Promise<void> } };
/** The picture she touched becomes the picture of what opens (and back again). */
export function shareElement(from: HTMLElement | null | undefined, update: () => void, to?: () => HTMLElement | null | undefined) {
  const page = document as Transitions;
  if (!page.startViewTransition || stillness() || (!from && !to)) { update(); return; }
  const name = (element: HTMLElement | null | undefined, value: string) => { if (element) element.style.viewTransitionName = value; };
  name(from, "shared-photo");
  let target: HTMLElement | null | undefined;
  const done = () => { name(from, ""); name(target, ""); };
  page.startViewTransition(() => {
    update();
    name(from, "");
    target = to?.();
    name(target, "shared-photo");
  }).finished.then(done, done);
}

/** Small reactions that belong to no single component: one listener each for the whole site. */
export function MotionLayer({ path }: { path: string }) {
  useEffect(() => {
    const quiet = stillness();

    // Liquid press: light spreads from the exact point she touched.
    const press = (event: PointerEvent) => {
      const target = (event.target as Element | null)?.closest?.<HTMLElement>(".site .button, .site .visit-plan-option, .site .bk-pick, .site .hm-cats a");
      if (!target || quiet) return;
      const box = target.getBoundingClientRect();
      target.style.setProperty("--rx", `${event.clientX - box.left}px`);
      target.style.setProperty("--ry", `${event.clientY - box.top}px`);
      target.dataset.wave = target.dataset.wave === "a" ? "b" : "a";
    };
    const tap = (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (target?.closest?.(".bk-pick, .bk-extra input, .bk-days button, .visit-plan-option, [role=tab], .sd-extras input")) tick();
      // A link to another page shows that it is on its way.
      const link = target?.closest?.<HTMLAnchorElement>(".site a.button[href]");
      if (link && !event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && link.target !== "_blank"
        && link.origin === window.location.origin && link.pathname !== window.location.pathname) link.dataset.going = "";
    };
    const back = () => document.querySelectorAll<HTMLElement>("[data-going]").forEach((link) => { delete link.dataset.going; });

    // Velocity tilt: sliding rows lean with the speed of the finger and settle when it stops.
    const stops: (() => void)[] = [];
    if (!quiet) {
      document.querySelectorAll<HTMLElement>(".pr-grid, .hm-work-strip").forEach((row) => {
        let x = row.scrollLeft, time = performance.now(), rest = 0, slot = 0;
        const width = () => (row.firstElementChild as HTMLElement | null)?.offsetWidth || 1;
        const onScroll = () => {
          const now = performance.now();
          const speed = (row.scrollLeft - x) / Math.max(8, now - time);
          x = row.scrollLeft; time = now;
          row.style.setProperty("--tilt", `${Math.max(-7, Math.min(7, speed * 4)).toFixed(2)}deg`);
          const here = Math.round(x / width());
          if (here !== slot) { slot = here; tick(5); }
          window.clearTimeout(rest);
          rest = window.setTimeout(() => row.style.setProperty("--tilt", "0deg"), 90);
        };
        row.addEventListener("scroll", onScroll, { passive: true });
        stops.push(() => { window.clearTimeout(rest); row.removeEventListener("scroll", onScroll); });
      });
      // With a mouse, a package card leans towards the pointer.
      if (window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
        document.querySelectorAll<HTMLElement>(".pr-card").forEach((card) => {
          const lean = (event: PointerEvent) => {
            const box = card.getBoundingClientRect();
            card.style.setProperty("--lx", `${(((event.clientX - box.left) / box.width - 0.5) * 7).toFixed(2)}deg`);
            card.style.setProperty("--ly", `${((0.5 - (event.clientY - box.top) / box.height) * 5).toFixed(2)}deg`);
          };
          const settle = () => { card.style.setProperty("--lx", "0deg"); card.style.setProperty("--ly", "0deg"); };
          card.addEventListener("pointermove", lean); card.addEventListener("pointerleave", settle);
          stops.push(() => { card.removeEventListener("pointermove", lean); card.removeEventListener("pointerleave", settle); });
        });
        // The first screen is a scene with depth: near things move more than far ones.
        const scene = document.querySelector<HTMLElement>(".hm23-hero");
        if (scene) {
          let frame = 0;
          const look = (event: PointerEvent) => {
            window.cancelAnimationFrame(frame);
            frame = window.requestAnimationFrame(() => {
              scene.style.setProperty("--px", (event.clientX / window.innerWidth - 0.5).toFixed(3));
              scene.style.setProperty("--py", (event.clientY / window.innerHeight - 0.5).toFixed(3));
            });
          };
          scene.addEventListener("pointermove", look, { passive: true });
          stops.push(() => { window.cancelAnimationFrame(frame); scene.removeEventListener("pointermove", look); });
        }
      }
    }
    document.addEventListener("pointerdown", press, { passive: true });
    document.addEventListener("click", tap);
    window.addEventListener("pageshow", back);
    return () => {
      document.removeEventListener("pointerdown", press); document.removeEventListener("click", tap); window.removeEventListener("pageshow", back);
      back(); stops.forEach((stop) => stop());
    };
  }, [path]);
  return null;
}
