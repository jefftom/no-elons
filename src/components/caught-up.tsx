"use client";

/**
 * "You're all caught up": the line between what's new and what you've seen.
 *
 * Your place is kept in this browser and never sent to the server. How far you
 * read is your business.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check } from "lucide-react";
import { findCaughtUp, type FeedEntry } from "@/lib/feed-merge";

type Place = {
  /** Rows up to this id were already there last time. */
  line: string | null;
  /** Where the line goes once something newer turns up. */
  next: string | null;
};

/** The line as drawn, per history entry, so Back doesn't shift the page by one banner. */
const places = new Map<string, Place>();

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null; // private mode, storage blocked: just no marker
  }
}

function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* see above */
  }
}

/** Returns the row to draw the marker before (-1 for none) and what to call once it has been seen. */
export function useCaughtUp(viewerId: string | null, entries: FeedEntry[], memoryKey: string) {
  const storageKey = viewerId ? `noelons:caught-up:${viewerId}` : null;
  const newest = useMemo(() => entries.find((e) => !e.pinned)?.key ?? null, [entries]);
  const [place, setPlace] = useState<Place>(() => places.get(memoryKey) ?? { line: null, next: null });

  // First look: pick up where this browser left off (or start here, on a first visit).
  useEffect(() => {
    if (!storageKey || !newest) return;
    setPlace((p) => (p.line ? p : { line: read(storageKey) ?? newest, next: null }));
  }, [storageKey, newest]);

  // Something newer arrived after you'd caught up: move the line to where you were.
  if (place.next && newest && newest > place.next) setPlace({ line: place.next, next: null });

  useEffect(() => {
    places.set(memoryKey, place);
  }, [memoryKey, place]);

  const found = useMemo(
    () => (viewerId && place.line ? findCaughtUp(entries, place.line, viewerId) : null),
    [entries, place.line, viewerId],
  );

  const seen = useCallback(() => {
    if (!storageKey || !newest) return;
    write(storageKey, newest);
    setPlace((p) => (p.next === newest ? p : { ...p, next: newest }));
  }, [storageKey, newest]);

  // Nothing new above the line? Then you're caught up just by being here.
  const nothingNew = found?.news === false;
  useEffect(() => {
    if (nothingNew) seen();
  }, [nothingNew, seen]);

  return { index: found?.index ?? -1, seen };
}

export function CaughtUp({ onSeen }: { onSeen: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([entry]) => entry.isIntersecting && onSeen(), { threshold: 0.5 });
    io.observe(el);
    return () => io.disconnect();
  }, [onSeen]);
  return (
    <div ref={ref} role="separator" aria-label="You're all caught up" className="flex items-center gap-3.5 bg-accent-soft/60 px-4 py-4">
      <span className="grid size-11 shrink-0 place-items-center rounded-full bg-accent text-accent-ink">
        <Check size={22} strokeWidth={3} aria-hidden />
      </span>
      <span>
        <span className="block font-display text-[17px] font-extrabold tracking-tight">You&apos;re all caught up</span>
        <span className="block text-sm text-muted">That&apos;s everything new from people you follow. No filler, no “suggested for you”.</span>
      </span>
    </div>
  );
}
