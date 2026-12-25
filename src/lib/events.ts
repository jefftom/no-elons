/**
 * Events: turning a clock on a wall into a moment and back, saying when
 * something is, and the file that puts it in your calendar.
 *
 * An event happens somewhere, so its times are shown on that place's clock,
 * whoever is looking. Readers on another clock get theirs as well.
 */

export type EventTimes = { startsAt: Date; endsAt: Date | null; timeZone: string };
export type EventDetails = EventTimes & { title: string; place: string };

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/** With no end given, it counts as over this long after it starts. */
const USUAL_LENGTH = 3 * HOUR;
export const overAt = (e: Pick<EventTimes, "startsAt" | "endsAt">): Date => e.endsAt ?? new Date(e.startsAt.getTime() + USUAL_LENGTH);

export type EventState = "ahead" | "on" | "over" | "cancelled";
export function eventState(e: EventTimes & { cancelled: boolean }, now: Date = new Date()): EventState {
  if (e.cancelled) return "cancelled";
  if (overAt(e) <= now) return "over";
  return e.startsAt <= now ? "on" : "ahead";
}

/** Whether its author can still change it. The server has the last word (`editPost`). */
export const canChangeEvent = (e: EventTimes & { cancelled: boolean }, club: { takenOut: boolean; closed: boolean; joined: boolean } | null, now?: Date): boolean =>
  ["ahead", "on"].includes(eventState(e, now)) && !!club && club.joined && !club.closed && !club.takenOut;

// ── Clocks ──────────────────────────────────────────────────────────────────

/** "America/New_York" as this machine spells it, or null if it isn't a place's clock. Offsets like "+05:00" don't count: they miss daylight saving. */
export function parseTimeZone(input: string): string | null {
  if (!/^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+)*$/.test(input) || input.length > 64) return null;
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: input }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

/** `zone` undefined means the device's own. Only ever used that way in the browser. */
function formatter(options: Intl.DateTimeFormatOptions) {
  const made = new Map<string | undefined, Intl.DateTimeFormat>();
  return (date: Date, zone: string | undefined): Record<string, string> => {
    let format = made.get(zone);
    if (!format) made.set(zone, (format = new Intl.DateTimeFormat("en-US", { ...options, timeZone: zone })));
    return Object.fromEntries(format.formatToParts(date).map((p) => [p.type, p.value]));
  };
}
const digits = formatter({ year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const words = formatter({ weekday: "short", year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", hour12: true, timeZoneName: "short" });

/** What a clock there says, as a date and time field wants it: "2027-01-03T19:00". */
export function wallClock(date: Date, zone?: string): string {
  const p = digits(date, zone);
  return `${p.year.padStart(4, "0")}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

const asUtc = (clock: string) => Date.parse(`${clock}Z`);

/**
 * The moment a clock in that zone says this. Null if it isn't a date.
 * When clocks go back, a time happens twice, and we take the first. When they
 * go forward, a time never happens, and we take the same distance after the
 * jump. That's what calendar apps do.
 */
export function fromWallClock(input: string, zone: string): Date | null {
  const clock = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(:\d{2}(\.\d+)?)?$/.exec(input.trim())?.[1];
  if (!clock) return null;
  const target = asUtc(clock);
  // Date.parse lets some impossible days through, as the day they'd roll over to.
  if (Number.isNaN(target) || new Date(target).toISOString().slice(0, 16) !== clock) return null;
  const offsetAt = (t: number) => asUtc(wallClock(new Date(t), zone)) - t;
  const before = target - offsetAt(target - DAY);
  const after = target - offsetAt(target + DAY);
  const real = [before, after].filter((t) => asUtc(wallClock(new Date(t), zone)) === target);
  return new Date(real.length ? Math.min(...real) : before);
}

// ── Words ───────────────────────────────────────────────────────────────────

const dayOf = (date: Date, zone?: string) => wallClock(date, zone).slice(0, 10);

/** "Today", "Tomorrow", "Sat, Jan 3", or "Sat, Jan 3, 2027". Without a `now` it never depends on when it's read. */
function dayName(date: Date, now: Date | null, zone?: string): string {
  const p = words(date, zone);
  const full = `${p.weekday}, ${p.month} ${p.day}`;
  if (!now) return `${full}, ${p.year}`;
  const today = dayOf(now, zone);
  const days = (asUtc(`${dayOf(date, zone)}T00:00`) - asUtc(`${today}T00:00`)) / DAY;
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  return p.year === today.slice(0, 4) ? full : `${full}, ${p.year}`;
}

const clockTime = (date: Date, zone?: string) => {
  const p = words(date, zone);
  return { time: `${p.hour}:${p.minute}`, half: p.dayPeriod, zone: p.timeZoneName };
};

/** "Sat, Jan 3 · 7:00 – 9:00 PM EST" */
export function eventWhen(e: EventTimes, now: Date | null = new Date()): string {
  const { timeZone, startsAt, endsAt } = e;
  const start = clockTime(startsAt, timeZone);
  const day = dayName(startsAt, now, timeZone);
  if (!endsAt) return `${day} · ${start.time} ${start.half} ${start.zone}`;
  const end = clockTime(endsAt, timeZone);
  // A night out ends the next day, but nobody would put it that way.
  if (dayOf(startsAt, timeZone) === dayOf(endsAt, timeZone) || endsAt.getTime() - startsAt.getTime() < 12 * HOUR) {
    const sameHalf = start.half === end.half && dayOf(startsAt, timeZone) === dayOf(endsAt, timeZone);
    return `${day} · ${start.time}${sameHalf ? "" : ` ${start.half}`} – ${end.time} ${end.half} ${start.zone}`;
  }
  return `${day}, ${start.time} ${start.half} – ${dayName(endsAt, now, timeZone)}, ${end.time} ${end.half} ${start.zone}`;
}

/** The start on the reader's own clock, or null if it's the same as the event's. `zone` is only for tests. */
export function yourTime(e: EventTimes, now: Date = new Date(), zone?: string): string | null {
  if (wallClock(e.startsAt, zone) === wallClock(e.startsAt, e.timeZone)) return null;
  const { time, half } = clockTime(e.startsAt, zone);
  const sameDay = dayOf(e.startsAt, zone) === dayOf(e.startsAt, e.timeZone);
  return `${sameDay ? "" : `${dayName(e.startsAt, now, zone)}, `}${time} ${half} your time`;
}

/** The little calendar page beside an event. */
export function calendarPage(e: EventTimes): { month: string; day: string } {
  const { month, day } = words(e.startsAt, e.timeZone);
  return { month, day };
}

// ── Calendar file ───────────────────────────────────────────────────────────

const icsTime = (date: Date) => date.toISOString().replace(/[-:]|\.\d+/g, "");
const icsText = (text: string) =>
  text
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ")
    .replace(/[\\;,]/g, "\\$&")
    .replace(/\n/g, "\\n");

/** Lines are at most 75 bytes, and one that carries on starts with a space. Never splits a character. */
function fold(line: string): string {
  const bytes = new TextEncoder();
  let out = "";
  let room = 75;
  for (const char of line) {
    const size = bytes.encode(char).length;
    if (size > room) {
      out += "\r\n ";
      room = 74;
    }
    out += char;
    room -= size;
  }
  return out;
}

/** An iCalendar file (RFC 5545), with a reminder an hour before. Adding it again after a change replaces the old copy. */
export function calendarFile(e: EventDetails & { id: string; about: string; url: string; revision: number; cancelled: boolean }, now: Date = new Date()): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//NoElons//Events//EN",
    "BEGIN:VEVENT",
    `UID:${e.id}@noelons`,
    `SEQUENCE:${e.revision}`,
    `DTSTAMP:${icsTime(now)}`,
    `DTSTART:${icsTime(e.startsAt)}`,
    ...(e.endsAt ? [`DTEND:${icsTime(e.endsAt)}`] : []),
    `SUMMARY:${icsText(e.title)}`,
    `LOCATION:${icsText(e.place)}`,
    `DESCRIPTION:${icsText([e.about, e.url].filter(Boolean).join("\n\n"))}`,
    `URL:${e.url}`,
    `STATUS:${e.cancelled ? "CANCELLED" : "CONFIRMED"}`,
    ...(e.cancelled ? [] : ["BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${icsText(e.title)}`, "TRIGGER:-PT1H", "END:VALARM"]),
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return lines.map((l) => `${fold(l)}\r\n`).join("");
}
