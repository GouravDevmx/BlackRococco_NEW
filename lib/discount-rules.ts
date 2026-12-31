/**
 * 1.26 (GS, 31 Dec): the arithmetic and the dates of a discount, with no database, so the browser,
 * the server and the tests all use the same rules.
 *
 * - One discount per visit. It never takes off more than what it applies to, so a total is never negative.
 * - A rule for some services counts those services and their own extras; a drink for the whole visit
 *   is not part of a service. A rule for the whole visit counts everything.
 * - A package already has its own saving: each rule says whether it also applies to packages.
 * - The amount is rounded to whole pesos.
 */
export const DISCOUNT_LIMITS = { maxAmountCents: 1_000_000, maxPerClient: 10, note: 200 } as const;

export type DiscountMode = "PERCENT" | "FIXED";
export type DiscountRule = { mode: DiscountMode; percent: number; amountCents: number; serviceIds: string[]; bundles: boolean };
/** One service of the visit: its own price (its share, inside a package) and its extras. */
export type DiscountLine = { serviceId: string; inBundle: boolean; priceCents: number; extras: { priceCents: number; wholeVisit?: boolean }[] };

/** The part of the visit a rule applies to. */
export function discountBase(rule: DiscountRule, lines: DiscountLine[]) {
  const scoped = rule.serviceIds.length > 0;
  const covered = lines.filter((line) => (rule.bundles || !line.inBundle) && (!scoped || rule.serviceIds.includes(line.serviceId)));
  if (!covered.length) return 0;
  const own = covered.reduce((sum, line) => sum + line.priceCents + line.extras.filter((extra) => !extra.wholeVisit).reduce((all, extra) => all + extra.priceCents, 0), 0);
  // The whole-visit extras ride on the first service, whichever it is: they count only for a whole-visit rule.
  const shared = scoped ? 0 : lines.flatMap((line) => line.extras).filter((extra) => extra.wholeVisit).reduce((sum, extra) => sum + extra.priceCents, 0);
  return own + shared;
}

export function discountCents(rule: DiscountRule, lines: DiscountLine[]) {
  const base = Math.max(0, discountBase(rule, lines));
  if (!base) return 0;
  const raw = rule.mode === "PERCENT"
    ? Math.round((base * Math.min(100, Math.max(0, rule.percent))) / 100 / 100) * 100
    : Math.max(0, rule.amountCents);
  // 100 % is the whole amount, centavos included.
  return rule.mode === "PERCENT" && rule.percent >= 100 ? base : Math.min(base, raw);
}

/** "15 %" or "$100". */
export function ruleValue(rule: Pick<DiscountRule, "mode" | "percent" | "amountCents">) {
  return rule.mode === "PERCENT" ? `${rule.percent} %` : `$${(rule.amountCents / 100).toLocaleString("en-US")}`;
}

export type DateWindow = "DAY" | "WEEK" | "MONTH";
const pad = (value: number) => String(value).padStart(2, "0");
const lastDay = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();
const plusDays = (date: string, days: number) => {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
};

/** A yearly date's window in one year. 29 February is 28 February in the other years. */
export function yearlyWindow(month: number, day: number, window: DateWindow, year: number) {
  if (window === "MONTH") return { from: `${year}-${pad(month)}-01`, until: `${year}-${pad(month)}-${pad(lastDay(year, month))}` };
  const date = `${year}-${pad(month)}-${pad(Math.min(day, lastDay(year, month)))}`;
  return window === "WEEK" ? { from: plusDays(date, -3), until: plusDays(date, 3) } : { from: date, until: date };
}

/**
 * The celebration a visit day belongs to, with the year it counts for: 30 December 2026 is in the
 * week of a birthday on 1 January 2027, so it uses up the 2027 one.
 */
export function yearlyMatch(month: number, day: number, window: DateWindow, visitDate: string) {
  const visitYear = Number(visitDate.slice(0, 4));
  for (const year of [visitYear, visitYear + 1, visitYear - 1]) {
    const range = yearlyWindow(month, day, window, year);
    if (visitDate >= range.from && visitDate <= range.until) return { period: String(year), ...range };
  }
  return null;
}

const DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
export const isYearlyDate = (month: number | null | undefined, day: number | null | undefined) =>
  Boolean(month && day && month >= 1 && month <= 12 && day >= 1 && day <= DAYS[month - 1]);
