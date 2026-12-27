"use client";

import { useEffect, useState } from "react";
import { statusLabels } from "./api";
import type { AdminAppointment, AdminTechnician } from "./types";

/** Pixels per minute in the calendar: 30 minutes = 40 px. */
const SCALE = 40 / 30;
const SNAP = 15;

export type EmptySlot = { date: string; minutes: number; technicianId: string | null };

/** "YYYY-MM-DD" of a moment in the salon's time zone. */
export function localDay(value: string | Date, timezone: string) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(value));
}

/** Minutes after local midnight of a moment, in the salon's time zone. */
export function localMinutes(value: string | Date, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(value));
  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  return read("hour") * 60 + read("minute");
}

export function addDays(day: string, days: number) {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Monday of the week of a day. */
export function weekStart(day: string) {
  const weekday = new Date(`${day}T12:00:00Z`).getUTCDay(); // 0 = Sunday
  return addDays(day, weekday === 0 ? -6 : 1 - weekday);
}

const weekdayOf = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();

/** One color per specialist (strong line + soft fill), easy to tell apart and readable with dark text. */
const PALETTE = [
  { line: "#b8487a", fill: "#fbe9f1" }, // rosa
  { line: "#2f6f8f", fill: "#e5f0f6" }, // azul petróleo
  { line: "#4f8a5b", fill: "#e8f3ea" }, // salvia
  { line: "#b0761a", fill: "#fbf0dc" }, // ámbar
  { line: "#7656a8", fill: "#efe9f8" }, // violeta
  { line: "#c4553f", fill: "#fbe8e3" }, // coral
  { line: "#23877c", fill: "#e1f3f1" }, // turquesa
  { line: "#56607a", fill: "#eceff4" }, // pizarra
];
export type TechColor = (typeof PALETTE)[number];

/**
 * Colors follow the order specialists were added (ids grow with time), so someone new gets the
 * next color and nobody else's changes.
 */
export function technicianColors(technicians: { id: string }[]) {
  const map = new Map<string, TechColor>();
  [...technicians].sort((a, b) => a.id.localeCompare(b.id)).forEach((technician, index) => map.set(technician.id, PALETTE[index % PALETTE.length]));
  return map;
}
const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** How the other specialist of the same visit fits this block: at the same time, or before / after it. */
type Partner = { name: string; when: "together" | "after" | "before"; at: number };
type Block = { appointment: AdminAppointment; itemId: string; technicianId: string; technicianName: string; serviceName: string; start: number; end: number; day: string; partners: Partner[] };

function blocksOf(appointments: AdminAppointment[], timezone: string, showCancelled: boolean): Block[] {
  return appointments
    // Cancelled visits stay hidden unless asked, except those that still need a refund.
    .filter((appointment) => showCancelled || appointment.status !== "CANCELLED" || appointment.paymentStatus === "REFUND_PENDING")
    .flatMap((appointment) => {
      const timed = appointment.items.map((item) => ({
        item,
        start: localMinutes(item.startAt, timezone),
        end: Math.max(localMinutes(item.startAt, timezone) + 15, localMinutes(item.endAt, timezone) || 24 * 60),
      }));
      return timed.map(({ item, start, end }) => {
        // One entry per other specialist, her nearest part first.
        const partners = new Map<string, Partner>();
        for (const other of [...timed].sort((left, right) => left.start - right.start)) {
          if (other.item.technician.id === item.technician.id || partners.has(other.item.technician.id)) continue;
          const when = other.start < end && other.end > start ? "together" : other.start >= end ? "after" : "before";
          partners.set(other.item.technician.id, { name: other.item.technician.name, when, at: other.start });
        }
        return {
          appointment,
          itemId: item.id,
          technicianId: item.technician.id,
          technicianName: item.technician.name,
          serviceName: item.service.name,
          start,
          end,
          day: localDay(item.startAt, timezone),
          partners: [...partners.values()],
        };
      });
    });
}

/** "Juntas con Paola" (same time), "Luego con Paola, 12:15" or "Antes con Rebeca, 11:00". */
function partnerLabel(partners: Partner[]) {
  return partners
    .map((partner) => (partner.when === "together" ? `Juntas con ${partner.name}` : `${partner.when === "after" ? "Luego" : "Antes"} con ${partner.name}, ${clock(partner.at)}`))
    .join(" · ");
}

/** First and last minute shown: the team's hours that day and every visit, on whole hours. */
function gridRange(technicians: AdminTechnician[], days: string[], blocks: Block[]) {
  let start = Infinity;
  let end = -Infinity;
  for (const day of days) {
    for (const technician of technicians) {
      for (const window of technician.schedules.filter((item) => item.dayOfWeek === weekdayOf(day))) {
        start = Math.min(start, window.startMinutes);
        end = Math.max(end, window.endMinutes);
      }
    }
  }
  for (const block of blocks) {
    start = Math.min(start, block.start);
    end = Math.max(end, block.end);
  }
  if (!Number.isFinite(start)) { start = 9 * 60; end = 19 * 60; }
  return { start: Math.floor(start / 60) * 60, end: Math.min(24 * 60, Math.ceil(end / 60) * 60) };
}

function useNowMinutes(timezone: string) {
  const [now, setNow] = useState<{ day: string; minutes: number } | null>(null);
  useEffect(() => {
    const tick = () => setNow({ day: localDay(new Date(), timezone), minutes: localMinutes(new Date(), timezone) });
    const first = window.setTimeout(tick, 0);
    const timer = window.setInterval(tick, 60_000);
    return () => { window.clearTimeout(first); window.clearInterval(timer); };
  }, [timezone]);
  return now;
}

function BlockButton({ block, selected, onSelect, showTechnician, style, colors }: { block: Block; selected: boolean; onSelect: (appointment: AdminAppointment) => void; showTechnician?: boolean; style: React.CSSProperties; colors: Map<string, TechColor> }) {
  const { appointment } = block;
  const status = appointment.status.toLowerCase();
  const short = block.end - block.start <= 30;
  const own = colors.get(block.technicianId) ?? PALETTE[PALETTE.length - 1];
  // A visit shared by two specialists (for example manos and pies at the same time) shows both colors.
  const partnerIds = [...new Set(appointment.items.map((item) => item.technician.id).filter((id) => id !== block.technicianId))];
  const shared = block.partners.length > 0;
  const partnerColor = shared ? colors.get(partnerIds[0]) ?? own : own;
  const tint = { ["--tech-line" as string]: own.line, ["--tech-fill" as string]: own.fill, ["--partner-line" as string]: partnerColor.line, ["--partner-fill" as string]: partnerColor.fill };
  const flag = short ? "" : appointment.paymentStatus === "PENDING" && appointment.status === "PENDING" ? "Anticipo pendiente" : appointment.paymentStatus === "REFUND_PENDING" ? "Reembolso pendiente" : "";
  // Short blocks keep what fits: the money flag first, then the shared tag, then the service
  // (the stripes and the dashed border still say "shared" and "deposit pending" on their own).
  const length = block.end - block.start;
  let showShared = shared && !short;
  let showService = !short;
  if (length <= 45) {
    if (flag) showShared = false;
    if (showShared || flag) showService = false;
  } else if (length <= 60 && showShared && flag) {
    showService = false;
  }
  return (
    <button
      type="button"
      className={`cal-block st-${status} ${shared ? "shared" : ""} ${selected ? "selected" : ""} ${short ? "short" : ""}`}
      style={{ ...style, ...tint }}
      onClick={(event) => { event.stopPropagation(); onSelect(appointment); }}
      aria-label={`${clock(block.start)} a ${clock(block.end)}, ${appointment.customer.name}, ${block.serviceName}, ${block.technicianName}${shared ? `, misma cita: ${partnerLabel(block.partners)}` : ""}, ${statusLabels[appointment.status] || appointment.status}`}
    >
      <span className="cal-time">{clock(block.start)}–{clock(block.end)}{showTechnician ? ` · ${block.technicianName}` : ""}</span>
      <strong>{appointment.customer.name}</strong>
      {showService ? <span className="cal-service">{block.serviceName}</span> : null}
      {showShared || flag ? (
        <span className="cal-tags">
          {showShared ? <span className="cal-shared"><i aria-hidden="true" /><b>{partnerLabel(block.partners)}</b></span> : null}
          {flag ? <span className="cal-flag">{flag}</span> : null}
        </span>
      ) : null}
    </button>
  );
}

function HourLabels({ start, end }: { start: number; end: number }) {
  const hours = [];
  for (let minute = start; minute < end; minute += 60) hours.push(minute);
  return (
    <div className="cal-hours" aria-hidden="true" style={{ height: (end - start) * SCALE }}>
      {hours.map((minute) => <span key={minute} style={{ top: (minute - start) * SCALE }}>{clock(minute)}</span>)}
    </div>
  );
}

/** Empty half hours: a tap opens a new visit there (the "+ Nueva cita" button is the keyboard way). */
function SlotTargets({ start, end, label, onPick }: { start: number; end: number; label: (minutes: number) => string; onPick: (minutes: number) => void }) {
  const slots = [];
  for (let minute = start; minute < end; minute += 30) slots.push(minute);
  return (
    <>
      {slots.map((minute) => (
        <button key={minute} type="button" tabIndex={-1} className="cal-slot" style={{ top: (minute - start) * SCALE, height: 30 * SCALE }} aria-label={label(minute)}
          onClick={(event) => {
            // Within the half hour, snap to the quarter that was tapped.
            const rect = event.currentTarget.getBoundingClientRect();
            const offset = Math.floor(((event.clientY - rect.top) / SCALE) / SNAP) * SNAP;
            onPick(minute + Math.max(0, Math.min(15, offset)));
          }} />
      ))}
    </>
  );
}

/**
 * One day, one column per specialist: her hours in white, time off greyed, each visit as a block
 * at its time. Tapping an empty time starts a new visit with that specialist at that time.
 */
export function AgendaDay({ date, timezone, technicians, appointments, technicianFilter, showCancelled, selectedId, canCreate, onSelect, onEmpty }: {
  date: string;
  timezone: string;
  technicians: AdminTechnician[];
  appointments: AdminAppointment[];
  technicianFilter: string;
  showCancelled: boolean;
  selectedId: string | null;
  canCreate: boolean;
  onSelect: (appointment: AdminAppointment) => void;
  onEmpty: (slot: EmptySlot) => void;
}) {
  const now = useNowMinutes(timezone);
  const colors = technicianColors(technicians);
  const blocks = blocksOf(appointments, timezone, showCancelled).filter((block) => block.day === date);
  const weekday = weekdayOf(date);
  const columns = technicians.filter((technician) =>
    (!technicianFilter || technician.id === technicianFilter) &&
    ((technician.active && technician.schedules.some((window) => window.dayOfWeek === weekday)) || blocks.some((block) => block.technicianId === technician.id)));
  const range = gridRange(columns, [date], blocks);
  const height = (range.end - range.start) * SCALE;
  if (!columns.length) {
    return <div className="empty-state"><strong>Nadie trabaja este día</strong><span>Revisa los horarios en Equipo o elige otro día.</span></div>;
  }
  return (
    <div className="cal" style={{ ["--cal-cols" as string]: columns.length }}>
      <div className="cal-head">
        <span className="cal-corner" />
        {columns.map((technician) => (
          <div key={technician.id} className="cal-col-head" style={{ ["--tech-line" as string]: colors.get(technician.id)?.line }}>
            <i className="tech-dot" aria-hidden="true" />{technician.name}
          </div>
        ))}
      </div>
      <div className="cal-body">
        <HourLabels start={range.start} end={range.end} />
        {columns.map((technician) => {
          const windows = technician.schedules.filter((window) => window.dayOfWeek === weekday);
          const away = technician.timeOff.filter((off) => off.active && localDay(off.startAt, timezone) <= date && localDay(off.endAt, timezone) >= date);
          return (
            <div key={technician.id} className="cal-col" style={{ height }} role="group" aria-label={`Agenda de ${technician.name}`}>
              {windows.map((window, index) => (
                <span key={index} className="cal-open" style={{ top: (Math.max(window.startMinutes, range.start) - range.start) * SCALE, height: (Math.min(window.endMinutes, range.end) - Math.max(window.startMinutes, range.start)) * SCALE }} />
              ))}
              {away.map((off) => {
                const from = localDay(off.startAt, timezone) < date ? range.start : Math.max(range.start, localMinutes(off.startAt, timezone));
                const to = localDay(off.endAt, timezone) > date ? range.end : Math.min(range.end, localMinutes(off.endAt, timezone));
                return to > from ? <span key={off.id} className="cal-away" style={{ top: (from - range.start) * SCALE, height: (to - from) * SCALE }}>{off.reason || "Ausente"}</span> : null;
              })}
              {canCreate ? <SlotTargets start={range.start} end={range.end} label={(minute) => `Nueva cita con ${technician.name} a las ${clock(minute)}`} onPick={(minutes) => onEmpty({ date, minutes, technicianId: technician.id })} /> : null}
              {blocks.filter((block) => block.technicianId === technician.id).map((block) => (
                <BlockButton key={block.itemId} block={block} colors={colors} selected={selectedId === block.appointment.id} onSelect={onSelect}
                  style={{ top: (block.start - range.start) * SCALE + 1, height: Math.max(22, (block.end - block.start) * SCALE - 2) }} />
              ))}
              {now && now.day === date && now.minutes >= range.start && now.minutes <= range.end ? <span className="cal-now" style={{ top: (now.minutes - range.start) * SCALE }} aria-hidden="true" /> : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Side-by-side lanes for visits that overlap on the same day (several specialists at once). */
function lanes(blocks: Block[]) {
  const sorted = [...blocks].sort((a, b) => a.start - b.start || a.end - b.end);
  const ends: number[] = [];
  const lane = new Map<string, number>();
  for (const block of sorted) {
    let index = ends.findIndex((end) => end <= block.start);
    if (index === -1) { index = ends.length; ends.push(block.end); } else ends[index] = block.end;
    lane.set(block.itemId, index);
  }
  return { lane, count: Math.max(1, ends.length) };
}

/** Seven days side by side; each visit shows its specialist. Tapping a day title opens that day. */
export function AgendaWeek({ start, timezone, locale, technicians, appointments, technicianFilter, showCancelled, selectedId, canCreate, onSelect, onEmpty, onOpenDay }: {
  start: string;
  timezone: string;
  locale: string;
  technicians: AdminTechnician[];
  appointments: AdminAppointment[];
  technicianFilter: string;
  showCancelled: boolean;
  selectedId: string | null;
  canCreate: boolean;
  onSelect: (appointment: AdminAppointment) => void;
  onEmpty: (slot: EmptySlot) => void;
  onOpenDay: (day: string) => void;
}) {
  const now = useNowMinutes(timezone);
  const colors = technicianColors(technicians);
  const days = Array.from({ length: 7 }, (_, index) => addDays(start, index));
  const blocks = blocksOf(appointments, timezone, showCancelled).filter((block) => !technicianFilter || block.technicianId === technicianFilter);
  const shownTechnicians = technicians.filter((technician) => technician.active && (!technicianFilter || technician.id === technicianFilter));
  const range = gridRange(shownTechnicians, days, blocks);
  const height = (range.end - range.start) * SCALE;
  const title = (day: string) => new Intl.DateTimeFormat(locale, { timeZone: "UTC", weekday: "short", day: "numeric" }).format(new Date(`${day}T12:00:00Z`));
  return (
    <div className="cal cal-week" style={{ ["--cal-cols" as string]: 7 }}>
      <div className="cal-head">
        <span className="cal-corner" />
        {days.map((day) => (
          <button type="button" key={day} className={`cal-col-head ${now?.day === day ? "today" : ""}`} onClick={() => onOpenDay(day)} aria-label={`Ver el ${title(day)}`}>
            {title(day)}<small>{blocks.filter((block) => block.day === day && block.appointment.status !== "CANCELLED").length || ""}</small>
          </button>
        ))}
      </div>
      <div className="cal-body">
        <HourLabels start={range.start} end={range.end} />
        {days.map((day) => {
          const dayBlocks = blocks.filter((block) => block.day === day);
          const { lane, count } = lanes(dayBlocks);
          const open = shownTechnicians.some((technician) => technician.schedules.some((window) => window.dayOfWeek === weekdayOf(day)));
          return (
            <div key={day} className={`cal-col ${open ? "open-day" : "closed-day"}`} style={{ height }}>
              {canCreate ? <SlotTargets start={range.start} end={range.end} label={(minute) => `Nueva cita el ${title(day)} a las ${clock(minute)}`} onPick={(minutes) => onEmpty({ date: day, minutes, technicianId: technicianFilter || null })} /> : null}
              {dayBlocks.map((block) => (
                <BlockButton key={block.itemId} block={block} colors={colors} showTechnician selected={selectedId === block.appointment.id} onSelect={onSelect}
                  style={{ top: (block.start - range.start) * SCALE + 1, height: Math.max(22, (block.end - block.start) * SCALE - 2), left: `calc(${(100 / count) * lane.get(block.itemId)!}% + 1px)`, width: `calc(${100 / count}% - 2px)` }} />
              ))}
              {now && now.day === day && now.minutes >= range.start && now.minutes <= range.end ? <span className="cal-now" style={{ top: (now.minutes - range.start) * SCALE }} aria-hidden="true" /> : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Who is who: each specialist's color, and how a shared visit looks. */
export function AgendaLegend({ technicians }: { technicians: AdminTechnician[] }) {
  const colors = technicianColors(technicians);
  const active = technicians.filter((technician) => technician.active);
  if (!active.length) return null;
  return (
    <div className="agenda-legend" role="group" aria-label="Colores de la agenda">
      {active.map((technician) => (
        <span key={technician.id} className="legend-tech" style={{ ["--tech-line" as string]: colors.get(technician.id)?.line, ["--tech-fill" as string]: colors.get(technician.id)?.fill }}>
          <i aria-hidden="true" />{technician.name}
        </span>
      ))}
      {active.length > 1 ? <span className="legend-shared"><i aria-hidden="true" />Cita compartida</span> : null}
      <span className="legend-pending"><i aria-hidden="true" />Anticipo pendiente</span>
    </div>
  );
}
