"use client";

import { guessBodyArea } from "@/lib/catalog";
import { useEffect, useRef, useState } from "react";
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
type Block = {
  appointment: AdminAppointment; itemId: string; technicianId: string; technicianName: string; serviceName: string;
  start: number; end: number; day: string; partners: Partner[];
  /** 1.12: the specialist's cleanup after it ends (minutes), and the body area for "color by service". */
  cleanup: number; area: "HANDS" | "FEET" | "OTHER";
};

/** How the calendar colors visits: by specialist (each her own color) or by service (manos / pies). */
export type ColorBy = "tech" | "service";
/** Colors by service, as the salon's spec asks: manos rose, pies teal, another area violet. */
const AREA_COLORS: Record<Block["area"], TechColor> = {
  HANDS: { line: "#f43f5e", fill: "#ffe4e6" } as TechColor,
  FEET: { line: "#0d9488", fill: "#ccfbf1" } as TechColor,
  OTHER: { line: "#7c3aed", fill: "#ede9fe" } as TechColor,
};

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
        const cleanup = item.blockedUntil ? Math.max(0, Math.round((new Date(item.blockedUntil).getTime() - new Date(item.endAt).getTime()) / 60_000)) : 0;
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
          // 1.15: the extras show on the block ("Gelish liso + Retiro de gel").
          serviceName: [item.service.name, ...(item.service.extras ?? []).map((extra) => extra.name)].join(" + "),
          start,
          end,
          day: localDay(item.startAt, timezone),
          partners: [...partners.values()],
          cleanup,
          area: guessBodyArea(item.service.category || item.service.name),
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

function BlockButton({ block, selected, onSelect, showTechnician, style, colors, colorBy = "tech", linked, onLink, partnerArea, onDragStart, dragging }: {
  block: Block; selected: boolean; onSelect: (appointment: AdminAppointment) => void; showTechnician?: boolean; style: React.CSSProperties; colors: Map<string, TechColor>;
  colorBy?: ColorBy; linked?: boolean; onLink?: (appointmentId: string | null) => void; partnerArea?: Block["area"];
  onDragStart?: (event: React.PointerEvent<HTMLButtonElement>) => void; dragging?: boolean;
}) {
  const { appointment } = block;
  const status = appointment.status.toLowerCase();
  const short = block.end - block.start <= 30;
  const own = colorBy === "service" ? AREA_COLORS[block.area] : colors.get(block.technicianId) ?? PALETTE[PALETTE.length - 1];
  // A visit shared by two specialists (for example manos and pies at the same time) shows both colors.
  const partnerIds = [...new Set(appointment.items.map((item) => item.technician.id).filter((id) => id !== block.technicianId))];
  const shared = block.partners.length > 0;
  const partnerColor = !shared ? own : colorBy === "service" ? AREA_COLORS[partnerArea ?? block.area] : colors.get(partnerIds[0]) ?? own;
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
      className={`cal-block st-${status} ${shared ? "shared" : ""} ${selected ? "selected" : ""} ${short ? "short" : ""} ${linked && shared ? "linked" : ""} ${onDragStart ? "movable" : ""} ${dragging ? "drag-source" : ""}`}
      style={{ ...style, ...tint }}
      onPointerDown={onDragStart}
      onClick={(event) => { event.stopPropagation(); onSelect(appointment); }}
      // The other part of the same visit lights up with it (spec NAIL-303).
      onMouseEnter={() => onLink?.(appointment.id)} onMouseLeave={() => onLink?.(null)}
      onFocus={() => onLink?.(appointment.id)} onBlur={() => onLink?.(null)}
      data-appointment={appointment.id}
    >
      <i className="cal-status" aria-hidden="true" />
      <span className="cal-time">{clock(block.start)}–{clock(block.end)}{showTechnician ? ` · ${block.technicianName}` : ""}</span>{" "}
      <strong>{appointment.customer.name}</strong>{" "}
      {showService ? <><span className="cal-service">{block.serviceName}</span>{" "}</> : null}
      {showShared || flag ? (
        <span className="cal-tags">
          {showShared ? <span className="cal-shared"><svg aria-hidden="true" viewBox="0 0 16 16" width="11" height="11"><path d="M6.5 9.5l3-3M5 11a2.1 2.1 0 0 1 0-3l1.5-1.5M11 5a2.1 2.1 0 0 1 0 3L9.5 9.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg><b>{partnerLabel(block.partners)}</b></span> : null}
          {/* The leading space keeps "Juntas con Camila Anticipo pendiente" apart for assistive tech; it never shows. */}
          {flag ? <span className="cal-flag">{showShared ? ` ${flag}` : flag}</span> : null}
        </span>
      ) : null}
      {/* What the block has no room to show, for screen readers (the name comes from the visible text). */}
      <span className="sr-only">
        {[
          ...(showService ? [] : [block.serviceName]),
          ...(showTechnician ? [] : [block.technicianName]),
          ...(shared && !showShared ? [`misma cita: ${partnerLabel(block.partners)}`] : []),
          statusLabels[appointment.status] || appointment.status,
        ].map((part) => `, ${part}`).join("")}
      </span>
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
/** How full the day is: minutes booked (with cleanup) out of the specialists' working minutes. */
function dayFullness(columns: AdminTechnician[], weekday: number, blocks: Block[]) {
  let open = 0;
  let taken = 0;
  for (const technician of columns) {
    for (const window of technician.schedules.filter((item) => item.dayOfWeek === weekday)) {
      open += window.endMinutes - window.startMinutes;
      for (const block of blocks.filter((item) => item.technicianId === technician.id && !["CANCELLED", "NO_SHOW"].includes(item.appointment.status))) {
        taken += Math.max(0, Math.min(window.endMinutes, block.end + block.cleanup) - Math.max(window.startMinutes, block.start));
      }
    }
  }
  return open ? Math.round((taken / open) * 100) : 0;
}

/** A visit dragged to another time or specialist on the day view (spec NAIL-303 / NAIL-902). */
export type DragMove = { appointment: AdminAppointment; itemId: string; technicianId: string; minutes: number };
export type MoveCheck = { ok: boolean; reason?: string };
const MOVABLE = ["PENDING", "CONFIRMED", "CHECKED_IN"];

export function AgendaDay({ date, timezone, technicians, appointments, technicianFilter, showCancelled, selectedId, canCreate, onSelect, onEmpty, colorBy = "tech", showCleanup = true, onCheckMove, onDropMove, stations }: {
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
  colorBy?: ColorBy;
  showCleanup?: boolean;
  /** Desktop drag-and-drop: checked while dragging (green or red), confirmed after the drop. */
  onCheckMove?: (move: DragMove) => Promise<MoveCheck>;
  onDropMove?: (move: DragMove) => void;
  /** NAIL-301: show the studio's chairs and tables as the columns instead of the specialists. */
  stations?: { chairs: number | null; tables: number | null } | null;
}) {
  const now = useNowMinutes(timezone);
  const colors = technicianColors(technicians);
  const [linkedId, setLinkedId] = useState<string | null>(null);
  const [drag, setDrag] = useState<null | { block: Block; x: number; y: number; minutes: number; technicianId: string; active: boolean }>(null);
  const [check, setCheck] = useState<{ key: string; state: "ok" | "bad"; reason?: string } | null>(null);
  const justDragged = useRef(false);
  const latestKey = useRef("");
  const dragKey = drag?.active ? `${drag.block.itemId}:${drag.technicianId}:${drag.minutes}` : "";
  // The move is checked with the server a moment after the pointer rests (no spam while moving).
  useEffect(() => {
    // Only the answer for where the pointer is now counts (an older, slower answer is dropped).
    latestKey.current = dragKey;
    // Back on its own spot: nothing to check. Until an answer comes for this spot it reads "Revisando…".
    if (!drag?.active || !onCheckMove || (!drag.minutes && drag.technicianId === drag.block.technicianId)) return;
    const key = dragKey;
    const keep = (value: { key: string; state: "ok" | "bad"; reason?: string }) => { if (latestKey.current === key) setCheck(value); };
    const timer = window.setTimeout(() => {
      onCheckMove({ appointment: drag.block.appointment, itemId: drag.block.itemId, technicianId: drag.technicianId, minutes: drag.minutes })
        .then((result) => keep({ key, state: result.ok ? "ok" : "bad", reason: result.reason }))
        .catch(() => keep({ key, state: "bad", reason: "No se pudo revisar." }));
    }, 250);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragKey]);
  function startDrag(block: Block) {
    if (!onDropMove || !MOVABLE.includes(block.appointment.status)) return undefined;
    return (event: React.PointerEvent<HTMLButtonElement>) => {
      // Mouse and pen only: on a phone a finger scrolls the agenda; "Reprogramar" is there instead.
      if (event.pointerType === "touch" || event.button !== 0) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      setDrag({ block, x: event.clientX, y: event.clientY, minutes: 0, technicianId: block.technicianId, active: false });
    };
  }
  function moveDrag(event: React.PointerEvent) {
    if (!drag) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (!drag.active && Math.hypot(dx, dy) < 6) return;
    const minutes = Math.round(dy / SCALE / 5) * 5;
    const column = document.elementsFromPoint(event.clientX, event.clientY).find((element) => element instanceof HTMLElement && element.dataset.technician) as HTMLElement | undefined;
    const technicianId = column?.dataset.technician ?? drag.technicianId;
    if (drag.active && minutes === drag.minutes && technicianId === drag.technicianId) return;
    setDrag({ ...drag, active: true, minutes, technicianId });
  }
  function endDrag() {
    if (!drag) return;
    if (drag.active) {
      justDragged.current = true;
      window.setTimeout(() => { justDragged.current = false; }, 0);
      if (drag.minutes || drag.technicianId !== drag.block.technicianId) {
        onDropMove?.({ appointment: drag.block.appointment, itemId: drag.block.itemId, technicianId: drag.technicianId, minutes: drag.minutes });
      }
    }
    setDrag(null);
    setCheck(null);
  }
  const select = (appointment: AdminAppointment) => { if (!justDragged.current) onSelect(appointment); };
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
  const fullness = dayFullness(columns, weekday, blocks);
  const duos = new Set(blocks.filter((block) => block.partners.length && block.appointment.status !== "CANCELLED").map((block) => block.appointment.id)).size;
  const areaOf = (appointmentId: string, technicianId: string) => blocks.find((block) => block.appointment.id === appointmentId && block.technicianId !== technicianId)?.area;
  if (stations) {
    return <StationDay blocks={blocks.filter((block) => block.appointment.status !== "CANCELLED")} range={range} stations={stations} colors={colors} colorBy={colorBy} showCleanup={showCleanup} selectedId={selectedId} onSelect={onSelect} now={now && now.day === date ? now.minutes : null} fullness={fullness} />;
  }
  return (
    <div className={`cal ${drag?.active ? "dragging" : ""}`} style={{ ["--cal-cols" as string]: columns.length }}
      onPointerMove={drag ? moveDrag : undefined} onPointerUp={drag ? endDrag : undefined} onPointerCancel={drag ? () => { setDrag(null); setCheck(null); } : undefined}
      onKeyDown={drag ? (event) => { if (event.key === "Escape") { setDrag(null); setCheck(null); } } : undefined}>
      <p className="cal-kpis" aria-live="polite">
        <span className="cal-kpi"><b>{fullness}%</b> ocupado</span>
        {duos ? <span className="cal-kpi duo"><b>{duos}</b> {duos === 1 ? "cita con dos especialistas" : "citas con dos especialistas"}</span> : null}
      </p>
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
            <div key={technician.id} className="cal-col" style={{ height }} role="group" aria-label={`Agenda de ${technician.name}`} data-technician={technician.id}>
              {windows.map((window, index) => (
                <span key={index} className="cal-open" style={{ top: (Math.max(window.startMinutes, range.start) - range.start) * SCALE, height: (Math.min(window.endMinutes, range.end) - Math.max(window.startMinutes, range.start)) * SCALE }} />
              ))}
              {away.map((off) => {
                const from = localDay(off.startAt, timezone) < date ? range.start : Math.max(range.start, localMinutes(off.startAt, timezone));
                const to = localDay(off.endAt, timezone) > date ? range.end : Math.min(range.end, localMinutes(off.endAt, timezone));
                return to > from ? <span key={off.id} className="cal-away" style={{ top: (from - range.start) * SCALE, height: (to - from) * SCALE }}>{off.reason || "Ausente"}</span> : null;
              })}
              {canCreate ? <SlotTargets start={range.start} end={range.end} label={(minute) => `Nueva cita con ${technician.name} a las ${clock(minute)}`} onPick={(minutes) => onEmpty({ date, minutes, technicianId: technician.id })} /> : null}
              {showCleanup ? blocks.filter((block) => block.technicianId === technician.id && block.cleanup > 0 && block.appointment.status !== "CANCELLED").map((block) => (
                <span key={`${block.itemId}-cleanup`} className="cal-cleanup" style={{ top: (block.end - range.start) * SCALE, height: Math.max(8, block.cleanup * SCALE - 1) }} title={`Limpieza ${block.cleanup} min`}>
                  {block.cleanup >= 15 ? "Limpieza" : null}
                </span>
              )) : null}
              {blocks.filter((block) => block.technicianId === technician.id).map((block) => (
                <BlockButton key={block.itemId} block={block} colors={colors} selected={selectedId === block.appointment.id} onSelect={select}
                  colorBy={colorBy} linked={linkedId === block.appointment.id} onLink={setLinkedId} partnerArea={areaOf(block.appointment.id, block.technicianId)}
                  onDragStart={startDrag(block)} dragging={drag?.active && drag.block.itemId === block.itemId}
                  style={{ top: (block.start - range.start) * SCALE + 1, height: Math.max(22, (block.end - block.start) * SCALE - 2) }} />
              ))}
              {drag?.active && drag.technicianId === technician.id ? (
                <div className={`cal-ghost ${!drag.minutes && drag.technicianId === drag.block.technicianId ? "" : check?.key === dragKey ? check.state : "checking"}`} aria-hidden="true"
                  style={{ top: (drag.block.start + drag.minutes - range.start) * SCALE + 1, height: Math.max(22, (drag.block.end - drag.block.start) * SCALE - 2), minHeight: 46 }}>
                  <b>{clock(drag.block.start + drag.minutes)}–{clock(drag.block.end + drag.minutes)}</b>
                  <span>{!drag.minutes && drag.technicianId === drag.block.technicianId ? "Suelta en otra hora" : check?.key === dragKey ? check.state === "ok" ? "Se puede mover" : check.reason || "No cabe aquí" : "Revisando…"}</span>
                </div>
              ) : null}
              {now && now.day === date && now.minutes >= range.start && now.minutes <= range.end ? <span className="cal-now" style={{ top: (now.minutes - range.start) * SCALE }} aria-hidden="true" /> : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * NAIL-301 station view: which chair or table each service of the day uses. Pedicures take a
 * chair; a manicure done during the same client's pedicure stays in that chair (portable kit);
 * other manicures take a table; other areas get their own column. When more run at once than
 * the studio has (limits set after the bookings), an extra column says so.
 */
function stationLayout(blocks: Block[], chairs: number | null, tables: number | null) {
  const sorted = [...blocks].sort((a, b) => a.start - b.start || a.end - b.end);
  const where = new Map<string, string>();
  const lanesOf = (kind: "chair" | "table", limit: number | null) => {
    const ends: number[] = [];
    return (block: Block) => {
      let index = ends.findIndex((end) => end <= block.start);
      if (index === -1) { index = ends.length; ends.push(0); }
      ends[index] = block.end + block.cleanup;
      return `${kind}-${index}${limit != null && index >= limit ? "-extra" : ""}`;
    };
  };
  const chair = lanesOf("chair", chairs);
  const table = lanesOf("table", tables);
  for (const block of sorted) if (block.area === "FEET") where.set(block.itemId, chair(block));
  for (const block of sorted) {
    if (block.area === "FEET") continue;
    const feet = block.area === "HANDS" ? sorted.find((other) => other.appointment.id === block.appointment.id && other.area === "FEET" && other.start <= block.start && other.end >= block.end) : undefined;
    if (feet) where.set(block.itemId, where.get(feet.itemId)!);
    else if (block.area === "HANDS") where.set(block.itemId, table(block));
    else where.set(block.itemId, "other");
  }
  const used = new Set(where.values());
  const columns: { id: string; name: string }[] = [];
  const add = (kind: "chair" | "table", limit: number | null, label: string) => {
    const count = Math.max(limit ?? 0, ...[...used].filter((id) => id.startsWith(`${kind}-`)).map((id) => Number(id.split("-")[1]) + 1));
    for (let index = 0; index < count; index += 1) {
      const extra = limit != null && index >= limit;
      columns.push({ id: `${kind}-${index}${extra ? "-extra" : ""}`, name: extra ? `${label} extra` : `${label} ${index + 1}` });
    }
  };
  add("chair", chairs, "Sillón");
  add("table", tables, "Mesa");
  if (used.has("other")) columns.push({ id: "other", name: "Otra zona" });
  return { columns, where };
}

function StationDay({ blocks, range, stations, colors, colorBy, showCleanup, selectedId, onSelect, now, fullness }: {
  blocks: Block[]; range: { start: number; end: number }; stations: { chairs: number | null; tables: number | null };
  colors: Map<string, TechColor>; colorBy: ColorBy; showCleanup: boolean; selectedId: string | null;
  onSelect: (appointment: AdminAppointment) => void; now: number | null; fullness: number;
}) {
  const { columns, where } = stationLayout(blocks, stations.chairs, stations.tables);
  const height = (range.end - range.start) * SCALE;
  if (!columns.length) return <div className="empty-state"><strong>Sin sillones ni mesas</strong><span>Escribe cuántos tienes en Configuración → Tu estudio.</span></div>;
  return (
    <div className="cal cal-stations" style={{ ["--cal-cols" as string]: columns.length }}>
      <p className="cal-kpis"><span className="cal-kpi"><b>{fullness}%</b> ocupado</span></p>
      <div className="cal-head">
        <span className="cal-corner" />
        {columns.map((column) => <div key={column.id} className={`cal-col-head ${column.id.endsWith("extra") ? "over" : ""}`}>{column.name}</div>)}
      </div>
      <div className="cal-body">
        <HourLabels start={range.start} end={range.end} />
        {columns.map((column) => {
          const mine = blocks.filter((block) => where.get(block.itemId) === column.id);
          const { lane, count } = lanes(mine);
          return (
            <div key={column.id} className="cal-col" style={{ height }} role="group" aria-label={column.name}>
              {showCleanup ? mine.filter((block) => block.cleanup > 0).map((block) => (
                <span key={`${block.itemId}-cleanup`} className="cal-cleanup" style={{ top: (block.end - range.start) * SCALE, height: Math.max(8, block.cleanup * SCALE - 1) }} title={`Limpieza ${block.cleanup} min`} />
              )) : null}
              {mine.map((block) => (
                <BlockButton key={block.itemId} block={block} colors={colors} colorBy={colorBy} showTechnician selected={selectedId === block.appointment.id} onSelect={onSelect}
                  style={{ top: (block.start - range.start) * SCALE + 1, height: Math.max(22, (block.end - block.start) * SCALE - 2), left: `calc(${(100 / count) * lane.get(block.itemId)!}% + 1px)`, width: `calc(${100 / count}% - 2px)` }} />
              ))}
              {now != null && now >= range.start && now <= range.end ? <span className="cal-now" style={{ top: (now - range.start) * SCALE }} aria-hidden="true" /> : null}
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
export function AgendaWeek({ start, timezone, locale, technicians, appointments, technicianFilter, showCancelled, selectedId, canCreate, onSelect, onEmpty, onOpenDay, colorBy = "tech" }: {
  colorBy?: ColorBy;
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
          <button type="button" key={day} className={`cal-col-head ${now?.day === day ? "today" : ""}`} onClick={() => onOpenDay(day)}>
            <span className="sr-only">Ver el </span>{title(day)}{(() => {
              const count = blocks.filter((block) => block.day === day && block.appointment.status !== "CANCELLED").length;
              return count ? <small><span className="sr-only">, </span>{count}<span className="sr-only"> {count === 1 ? "cita" : "citas"}</span></small> : <small />;
            })()}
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
                <BlockButton colorBy={colorBy} key={block.itemId} block={block} colors={colors} showTechnician selected={selectedId === block.appointment.id} onSelect={onSelect}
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
export function AgendaLegend({ technicians, colorBy = "tech", showCleanup = true }: { technicians: AdminTechnician[]; colorBy?: ColorBy; showCleanup?: boolean }) {
  const colors = technicianColors(technicians);
  const active = technicians.filter((technician) => technician.active);
  if (!active.length) return null;
  const swatch = (color: TechColor) => ({ ["--tech-line" as string]: color.line, ["--tech-fill" as string]: color.fill });
  return (
    <div className="agenda-legend" role="group" aria-label="Colores de la agenda">
      {colorBy === "service" ? (
        <>
          <span className="legend-tech" style={swatch(AREA_COLORS.HANDS)}><i aria-hidden="true" />Manos</span>
          <span className="legend-tech" style={swatch(AREA_COLORS.FEET)}><i aria-hidden="true" />Pies</span>
        </>
      ) : active.map((technician) => (
        <span key={technician.id} className="legend-tech" style={swatch(colors.get(technician.id)!)}>
          <i aria-hidden="true" />{technician.name}
        </span>
      ))}
      {active.length > 1 ? <span className="legend-shared"><i aria-hidden="true" />Cita compartida</span> : null}
      <span className="legend-pending"><i aria-hidden="true" />Anticipo pendiente</span>
      <span className="legend-status"><i className="st-confirmed" aria-hidden="true" />Confirmada</span>
      <span className="legend-status"><i className="st-checked_in" aria-hidden="true" />Llegó</span>
      <span className="legend-status"><i className="st-in_service" aria-hidden="true" />En servicio</span>
      <span className="legend-status"><i className="st-completed" aria-hidden="true" />Terminada</span>
      <span className="legend-status"><i className="st-no_show" aria-hidden="true" />No asistió</span>
      {showCleanup ? <span className="legend-cleanup"><i aria-hidden="true" />Limpieza</span> : null}
    </div>
  );
}
