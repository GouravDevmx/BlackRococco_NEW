const formatterCache = new Map<string, Intl.DateTimeFormat>();

export type ZonedParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};

function formatter(timeZone: string) {
  const cached = formatterCache.get(timeZone);
  if (cached) return cached;
  const value = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  formatterCache.set(timeZone, value);
  return value;
}

export function zonedParts(value: Date | string, timeZone: string): ZonedParts {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error("Invalid date");
  const parts = formatter(timeZone).formatToParts(date);
  const number = (type: Intl.DateTimeFormatPartTypes) => {
    const raw = parts.find((part) => part.type === type)?.value;
    if (!raw) throw new Error(`Missing ${type} while formatting date`);
    return Number(raw);
  };
  return {
    year: number("year"),
    month: number("month"),
    day: number("day"),
    hour: number("hour"),
    minute: number("minute"),
    second: number("second"),
  };
}

export function timeZoneOffsetMilliseconds(value: Date, timeZone: string): number {
  const parts = zonedParts(value, timeZone);
  const representedAsUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  const roundedInput = Math.floor(value.getTime() / 1000) * 1000;
  return representedAsUtc - roundedInput;
}

export function isValidLocalDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const [year, month, day] = date.split("-").map(Number);
  const value = new Date(Date.UTC(year, month - 1, day));
  return (
    value.getUTCFullYear() === year &&
    value.getUTCMonth() === month - 1 &&
    value.getUTCDate() === day
  );
}

export function zonedDateTimeToUtc(
  date: string,
  minutesAfterMidnight: number,
  timeZone: string,
): Date {
  if (!isValidLocalDate(date)) throw new Error("Invalid local date");
  if (!Number.isInteger(minutesAfterMidnight) || minutesAfterMidnight < 0 || minutesAfterMidnight >= 1440) {
    throw new Error("Invalid local time");
  }
  const [year, month, day] = date.split("-").map(Number);
  const hour = Math.floor(minutesAfterMidnight / 60);
  const minute = minutesAfterMidnight % 60;
  const wallClockUtc = Date.UTC(year, month - 1, day, hour, minute, 0, 0);

  let candidate = new Date(wallClockUtc);
  for (let i = 0; i < 3; i += 1) {
    const offset = timeZoneOffsetMilliseconds(candidate, timeZone);
    candidate = new Date(wallClockUtc - offset);
  }

  const actual = zonedParts(candidate, timeZone);
  if (
    actual.year !== year ||
    actual.month !== month ||
    actual.day !== day ||
    actual.hour !== hour ||
    actual.minute !== minute
  ) {
    throw new Error("Local time does not exist in configured timezone");
  }
  return candidate;
}

export function dateStringInTimeZone(value: Date | string, timeZone: string): string {
  const parts = zonedParts(value, timeZone);
  return `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}

export function minutesInTimeZone(value: Date | string, timeZone: string): number {
  const parts = zonedParts(value, timeZone);
  return parts.hour * 60 + parts.minute;
}

export function localToday(timeZone: string, now = new Date()): string {
  return dateStringInTimeZone(now, timeZone);
}

export function addLocalDays(date: string, days: number): string {
  if (!isValidLocalDate(date)) throw new Error("Invalid local date");
  const [year, month, day] = date.split("-").map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + days));
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}-${String(next.getUTCDate()).padStart(2, "0")}`;
}

export function compareLocalDates(left: string, right: string): number {
  return left.localeCompare(right);
}

export function dayOfWeekForLocalDate(date: string): number {
  if (!isValidLocalDate(date)) throw new Error("Invalid local date");
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

export function localDayBounds(date: string, timeZone: string): { start: Date; end: Date } {
  const start = zonedDateTimeToUtc(date, 0, timeZone);
  const end = zonedDateTimeToUtc(addLocalDays(date, 1), 0, timeZone);
  return { start, end };
}

export function formatInTimeZone(
  value: Date | string,
  timeZone: string,
  locale = "es-MX",
  options: Intl.DateTimeFormatOptions = { dateStyle: "medium", timeStyle: "short" },
): string {
  return new Intl.DateTimeFormat(locale, { ...options, timeZone }).format(new Date(value));
}

export function localDateInputValue(timeZone: string, now = new Date()): string {
  return localToday(timeZone, now);
}
