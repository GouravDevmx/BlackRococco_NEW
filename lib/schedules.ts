import { AppError } from "./errors";

export type ScheduleInput = { dayOfWeek: number; startMinutes: number; endMinutes: number };

export function validateScheduleWindows(windows: ScheduleInput[]): ScheduleInput[] {
  const normalized = windows
    .map((window) => ({
      dayOfWeek: Math.trunc(window.dayOfWeek),
      startMinutes: Math.trunc(window.startMinutes),
      endMinutes: Math.trunc(window.endMinutes),
    }))
    .sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.startMinutes - b.startMinutes);

  for (const window of normalized) {
    if (
      window.dayOfWeek < 0 ||
      window.dayOfWeek > 6 ||
      window.startMinutes < 0 ||
      window.endMinutes > 1440 ||
      window.startMinutes >= window.endMinutes
    ) {
      throw new AppError("Hay un horario de trabajo inválido.", 400, "INVALID_WORK_SCHEDULE");
    }
  }

  for (let index = 1; index < normalized.length; index += 1) {
    const previous = normalized[index - 1];
    const current = normalized[index];
    if (previous.dayOfWeek === current.dayOfWeek && previous.endMinutes > current.startMinutes) {
      throw new AppError("Los turnos de una especialista no pueden traslaparse.", 400, "OVERLAPPING_WORK_SCHEDULE");
    }
  }
  return normalized;
}
