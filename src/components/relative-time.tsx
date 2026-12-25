"use client";

import { useSyncExternalStore } from "react";
import { fullTimestamp, localTimestamp, relativeTime } from "@/lib/time";

/** One clock for every timestamp on the page, so "2m" doesn't sit there saying "2m" all afternoon. */
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;
let minute = 0;

function subscribe(fn: () => void) {
  listeners.add(fn);
  timer ??= setInterval(() => {
    minute++;
    for (const l of listeners) l();
  }, 60_000);
  return () => {
    listeners.delete(fn);
    if (listeners.size) return;
    clearInterval(timer);
    timer = undefined;
  };
}

const never = () => () => {};

/** The server doesn't know your time zone, so it renders UTC and the browser switches to your own clock. */
export const useIsLocal = () => useSyncExternalStore(never, () => true, () => false);

export function RelativeTime({ date, className = "" }: { date: Date; className?: string }) {
  const local = useIsLocal();
  useSyncExternalStore(subscribe, () => minute, () => 0);
  return (
    // A few seconds pass between render and hydration; "4m" becoming "5m" isn't an error.
    <time dateTime={date.toISOString()} title={local ? localTimestamp(date) : fullTimestamp(date)} className={className} suppressHydrationWarning>
      {relativeTime(date, new Date(), local ? "local" : "UTC")}
    </time>
  );
}

/** Date and time in full. Hover for UTC, so two people in different places can agree on when something happened. */
export function FullTime({ date, className = "" }: { date: Date; className?: string }) {
  const local = useIsLocal();
  return (
    <time dateTime={date.toISOString()} title={fullTimestamp(date)} className={className}>
      {local ? localTimestamp(date) : fullTimestamp(date)}
    </time>
  );
}
