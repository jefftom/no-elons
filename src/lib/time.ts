const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

type Zone = "UTC" | "local";

/** "local" leaves timeZone unset, which means the device's own. Only ever used in the browser. */
const format = (options: Intl.DateTimeFormatOptions) => ({
  UTC: new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" }),
  local: new Intl.DateTimeFormat("en-US", options),
});
const shortDate = format({ month: "short", day: "numeric" });
const shortDateYear = format({ month: "short", day: "numeric", year: "numeric" });
const fullFormat = format({ dateStyle: "medium", timeStyle: "short" });
const monthYear = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

/** Old-Twitter-style compact timestamps: "now", "42s", "5m", "3h", "Mar 4", "Mar 4, 2023". */
export function relativeTime(date: Date, now: Date = new Date(), zone: Zone = "UTC"): string {
  const diff = now.getTime() - date.getTime();
  if (diff < 10_000) return "now";
  if (diff < MINUTE) return `${Math.floor(diff / 1000)}s`;
  if (diff < HOUR) return `${Math.floor(diff / MINUTE)}m`;
  if (diff < DAY) return `${Math.floor(diff / HOUR)}h`;
  const year = (d: Date) => (zone === "UTC" ? d.getUTCFullYear() : d.getFullYear());
  return (year(date) === year(now) ? shortDate : shortDateYear)[zone].format(date);
}

export function fullTimestamp(date: Date): string {
  return `${fullFormat.UTC.format(date)} UTC`;
}

/** The same moment on the reader's own clock. */
export function localTimestamp(date: Date): string {
  return fullFormat.local.format(date);
}

export function joinedDate(date: Date): string {
  return monthYear.format(date);
}

/** 1234 → "1.2K", 1_200_000 → "1.2M" */
export function compactNumber(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0).replace(/\.0$/, "")}K`;
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
}
