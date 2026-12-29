// Lists every Spanish text the client side passes to t()/tr() (the keys of lib/i18n/en.ts).
// Used by tests/i18n.test.ts; run with --missing to print the ones without English.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOTS = ["app", "components", "lib"];
const SKIP = /(^|\/)(admin|api)(\/|$)|node_modules|\.test\./;
const CALL = /(?:\bt|\btr\(\s*(?:lang|"en"|"es")\s*,)\s*\(?\s*"((?:[^"\\]|\\.)*)"/g;

function files(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (SKIP.test(path)) return [];
    return statSync(path).isDirectory() ? files(path) : /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

/** Texts shown through t() from a variable (labels in lists): listed here so they are checked too. */
export const DYNAMIC_KEYS = [
  "Inicio", "Servicios", "Galería", "Mi cita", "Mi cuenta", "Lleno", "Cerrado", "Manos", "Pies", "Otra zona",
  "Pendiente de depósito", "Confirmada", "Llegó al salón", "Servicio en curso", "Completada", "Cancelada", "No asistió",
  "Preparación meticulosa y un acabado pensado para durar.",
  "Cancelada por la clienta en línea",
];

export function keys(root = process.cwd()) {
  const found = new Set(DYNAMIC_KEYS);
  for (const base of ROOTS) {
    for (const file of files(join(root, base))) {
      const text = readFileSync(file, "utf8");
      for (const match of text.matchAll(CALL)) found.add(JSON.parse(`"${match[1]}"`));
    }
  }
  return [...found].sort();
}

if (process.argv[1]?.endsWith("i18n-keys.mjs")) {
  const all = keys();
  if (process.argv.includes("--missing")) {
    const source = readFileSync("lib/i18n/en.ts", "utf8");
    const missing = all.filter((key) => !source.includes(JSON.stringify(key)));
    console.log(JSON.stringify(missing, null, 1));
    console.error(`${missing.length} of ${all.length} without English`);
  } else {
    console.log(all.length);
  }
}
