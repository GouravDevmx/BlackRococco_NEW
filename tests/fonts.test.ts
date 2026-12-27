import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * next/font writes fallback names unquoted into a CSS variable. A word that starts with a digit
 * ("Bodoni 72") makes the whole font list invalid, and every heading silently falls back to the
 * body font. Each fallback word must be a valid CSS identifier.
 */
describe("font fallbacks", () => {
  it("every fallback name is made of valid CSS identifiers", () => {
    const layout = readFileSync("app/layout.tsx", "utf8");
    const lists = [...layout.matchAll(/fallback:\s*\[([^\]]*)\]/g)].map((match) => [...match[1].matchAll(/"([^"]+)"/g)].map((name) => name[1]));
    expect(lists.length).toBe(3);
    for (const name of lists.flat()) {
      for (const word of name.split(" ")) expect(word, `"${name}"`).toMatch(/^-?[A-Za-z_][\w-]*$/);
    }
  });
});
