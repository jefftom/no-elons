"use client";

/**
 * Which things in Today you've already looked at. This stays in your browser:
 * the server never hears about it, so there's no list of who saw what for
 * anyone to ask for.
 */
import { useSyncExternalStore } from "react";
import { isUuid, uuidv7Timestamp } from "@/lib/ids";
import { TODAY_MS } from "@/lib/today";

/** The newest thing seen from each person, by their id. */
type Seen = Record<string, string>;

const KEY = "noelons:today-seen";
const listeners = new Set<() => void>();
let raw: string | null = null;
let seen: Seen = {};

function parse(text: string | null): Seen {
  try {
    const value = JSON.parse(text ?? "{}") as unknown;
    return Object.fromEntries(Object.entries(value ?? {}).filter((e): e is [string, string] => isUuid(e[1])));
  } catch {
    return {};
  }
}

export function getSeen(): Seen {
  try {
    const now = localStorage.getItem(KEY);
    if (now !== raw) {
      raw = now;
      seen = parse(now);
    }
  } catch {
    // Storage is blocked. What's in memory lasts until they close the tab.
  }
  return seen;
}

export function markSeen(personId: string, id: string): void {
  const before = getSeen();
  if (before[personId] >= id) return;
  // Anything older than a day has gone, so there's no reason to remember it.
  const fresh = Object.entries(before).filter(([, last]) => uuidv7Timestamp(last) > Date.now() - TODAY_MS);
  seen = { ...Object.fromEntries(fresh), [personId]: id };
  try {
    localStorage.setItem(KEY, JSON.stringify(seen));
    raw = localStorage.getItem(KEY);
  } catch {
    // As above.
  }
  for (const l of listeners) l();
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  window.addEventListener("storage", fn);
  return () => {
    listeners.delete(fn);
    window.removeEventListener("storage", fn);
  };
}

/** Null on the server, which doesn't know. */
export const useSeen = (): Seen | null => useSyncExternalStore(subscribe, getSeen, () => null);
