/**
 * 1.22: one description field, two uses. The first lines are the short text shown on cards and
 * lists; each later line that starts with "-" is one thing the service includes, and any other
 * later line is a note (how long it lasts, who it suits). Admin › Servicios explains the format.
 */
export type Description = { summary: string; includes: string[]; notes: string[] };

const BULLET = /^\s*[-•*]\s+/;

export function splitDescription(text: string | null | undefined): Description {
  const lines = (text ?? "").split(/\r?\n/).map((line) => line.trim());
  const summary: string[] = [];
  const includes: string[] = [];
  const notes: string[] = [];
  let first = true;
  for (const line of lines) {
    if (!line) { if (summary.length) first = false; continue; }
    if (BULLET.test(line)) { first = false; includes.push(line.replace(BULLET, "")); }
    else if (first) summary.push(line);
    else notes.push(line);
  }
  return { summary: summary.join(" "), includes, notes };
}

/** The short text only: cards, price lists, search results. */
export function shortDescription(text: string | null | undefined): string | null {
  return splitDescription(text).summary || null;
}
