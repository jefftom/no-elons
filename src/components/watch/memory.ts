"use client";

/**
 * What you've watched, and where Watch ended last time. This stays in your
 * browser: the server never hears about it.
 */
import { parseMemory, type Memory } from "@/lib/watch";

const key = (viewerId: string) => `noelons:watch:${viewerId}`;
/** For when storage is blocked: it lasts until they close the tab. */
const kept = new Map<string, Memory>();

export function recall(viewerId: string): Memory {
  try {
    const text = localStorage.getItem(key(viewerId));
    if (text) return parseMemory(text);
  } catch {
    // As above.
  }
  return kept.get(viewerId) ?? parseMemory(null);
}

export function remember(viewerId: string, change: (memory: Memory) => Memory): void {
  const before = recall(viewerId);
  const after = change(before);
  if (after === before) return;
  kept.set(viewerId, after);
  try {
    localStorage.setItem(key(viewerId), JSON.stringify(after));
  } catch {
    // As above.
  }
}
