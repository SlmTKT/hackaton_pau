import { config } from "../config.js";

function parts(d: Date, tz: string) {
  const f = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  });
  const o: Record<string, string> = {};
  for (const p of f.formatToParts(d)) o[p.type] = p.value;
  return o;
}

/** Offset of tz from UTC at instant d, in minutes. */
function offsetMinutes(d: Date, tz: string): number {
  const p = parts(d, tz);
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return Math.round((asUtc - Math.floor(d.getTime() / 1000) * 1000) / 60000);
}

/** ISO 8601 with the campus offset, e.g. 2026-11-30T23:59:00+03:00. */
export function toIsoLocal(d: Date, tz = config.campusTz): string {
  const p = parts(d, tz);
  const off = offsetMinutes(d, tz);
  const sign = off < 0 ? "-" : "+";
  const a = Math.abs(off);
  const hh = String(Math.floor(a / 60)).padStart(2, "0");
  const mm = String(a % 60).padStart(2, "0");
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}${sign}${hh}:${mm}`;
}

/** "YYYY-MM-DD HH:mm" in the campus zone. */
export function toLocalText(d: Date, tz = config.campusTz): string {
  const p = parts(d, tz);
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

/** Converts a wall-clock time in tz to an instant. */
function wallToDate(y: number, mo: number, d: number, h: number, mi: number, s: number, tz: string): Date {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s);
  let t = guess - offsetMinutes(new Date(guess), tz) * 60000;
  t = guess - offsetMinutes(new Date(t), tz) * 60000;
  return new Date(t);
}

/** The instant at wall-clock h:mm (on the same local calendar day as d) in tz. */
export function atLocalTime(d: Date, h: number, mi: number, tz = config.campusTz): Date {
  const p = parts(d, tz);
  return wallToDate(+p.year, +p.month, +p.day, h, mi, 0, tz);
}

/**
 * Parses an ISO date or datetime. Date-only → start/end of day in tz.
 * Datetimes without an offset are read as campus-local time.
 */
export function parseInstant(input: string, edge: "start" | "end", tz = config.campusTz): Date | undefined {
  const s = input.trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m) {
    const [y, mo, d] = [+m[1], +m[2], +m[3]];
    const dt = edge === "start" ? wallToDate(y, mo, d, 0, 0, 0, tz) : wallToDate(y, mo, d, 23, 59, 59, tz);
    return parts(dt, tz).day === m[3] ? dt : undefined;
  }
  const n = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?$/.exec(s);
  if (n) return wallToDate(+n[1], +n[2], +n[3], +n[4], +n[5], +(n[6] ?? 0), tz);
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}.*(Z|[+-]\d{2}:?\d{2})$/.test(s)) {
    const dt = new Date(s);
    return Number.isNaN(dt.getTime()) ? undefined : dt;
  }
  return undefined;
}

/** Campus calendar date "YYYY-MM-DD" for instant d. */
export function toLocalDate(d: Date, tz = config.campusTz): string {
  return toLocalText(d, tz).slice(0, 10);
}

/** Short weekday name ("Mon") in the campus zone. */
export function weekday(d: Date, tz = config.campusTz): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short" }).format(d);
}
