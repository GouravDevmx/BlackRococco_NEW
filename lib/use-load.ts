"use client";

import { useEffect, useRef } from "react";

/** Runs a load and keeps a failure from becoming an unhandled rejection. */
function run(load: () => unknown) {
  Promise.resolve()
    .then(load)
    .catch((error: unknown) => console.error("LOAD_FAILED", error instanceof Error ? error.message : error));
}

/**
 * Runs a data load after render, again whenever `load` changes.
 * The call is queued as a microtask so the effect never sets state
 * synchronously (no cascading renders), and a load queued just before
 * unmount is skipped. Loads should handle their own errors for the UI;
 * anything they let through is logged instead of crashing the page.
 */
export function useLoad(load: () => unknown) {
  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) run(load);
    });
    return () => {
      active = false;
    };
  }, [load]);
}

/** Like useLoad, but only on first mount; later refreshes are triggered explicitly. */
export function useLoadOnce(load: () => unknown) {
  const initial = useRef(load);
  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) run(initial.current);
    });
    return () => {
      active = false;
    };
  }, []);
}
