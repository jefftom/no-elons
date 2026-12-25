/**
 * "Today": a photo or a few words that are gone after 24 hours.
 *
 * Nobody is told who looked, and we don't record it either. Which ones you've
 * seen is only ever kept in your own browser (components/today/seen.ts).
 */
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export const TODAY_MS = 24 * HOUR;

/** What words sit on when there's no photo. White text passes AA on every part of each (tests/today.test.ts). */
export const PAPER_COLORS = {
  coral: ["#c2341a", "#9c1f52"],
  berry: ["#a3154f", "#62207a"],
  plum: ["#5b2a9d", "#2b2f86"],
  ocean: ["#0b6087", "#143a78"],
  forest: ["#1c6b3a", "#0d474d"],
  ink: ["#34303d", "#121016"],
} as const;

export type Paper = keyof typeof PAPER_COLORS;
export const PAPERS = Object.keys(PAPER_COLORS) as Paper[];

export const isPaper = (value: unknown): value is Paper => PAPERS.includes(value as Paper);

export const paperBackground = (paper: Paper) => `linear-gradient(160deg, ${PAPER_COLORS[paper].join(", ")})`;

/** "Gone in 5h". Hours round down, so it never promises longer than there is. */
export function timeLeft(expiresAt: Date, now: Date = new Date()): string {
  const left = expiresAt.getTime() - now.getTime();
  if (left <= 0) return "Gone";
  return left < HOUR ? `Gone in ${Math.max(1, Math.floor(left / MINUTE))}m` : `Gone in ${Math.floor(left / HOUR)}h`;
}

/** Where to start with someone: the first thing you haven't seen, or the beginning if you've seen it all. */
export function firstUnseen(ids: string[], seen: string | undefined): number {
  const i = ids.findIndex((id) => !seen || id > seen);
  return i < 0 ? 0 : i;
}
