/**
 * Where you are in Watch: which videos are new to you, and where they stop.
 *
 * It's worked out in the browser from two things only the browser knows: the
 * ones you've watched, and the newest one there was when you last got to the
 * end. Pure functions, so tests can poke at the corner cases.
 */

import { isUuid } from "./ids";

export type Place = {
  /** Everything up to this one had been there when you got to the end. Null if you never have. */
  line: string | null;
  /** The ones you've watched. */
  seen: string[];
};

type Clip = { id: string; author: { id: string } };

/** How many watched ones to remember. Only the ones since you last got to the end matter, so it's plenty. */
const REMEMBER = 500;

/** Is this one new to you? Your own never are. */
export function isNew(clip: Clip, place: Place, viewerId: string): boolean {
  return clip.author.id !== viewerId && (place.line === null || clip.id > place.line) && !place.seen.includes(clip.id);
}

/**
 * The new ones and the rest, both newest first. `complete` says there are no
 * more new ones to load: we've got as far as the line, or the very first video.
 * `cursor` is how far we've got, and null at the first video.
 */
export function sortOut<C extends Clip>(clips: C[], cursor: string | null, place: Place, viewerId: string): { fresh: C[]; rest: C[]; complete: boolean } {
  const fresh = clips.filter((c) => isNew(c, place, viewerId));
  return {
    fresh,
    rest: clips.filter((c) => !fresh.includes(c)),
    complete: !cursor || (place.line !== null && cursor <= place.line),
  };
}

/** What this browser remembers. Watched is watched, wherever it was, but Following and Everyone each have their own end. */
export type Memory = { following: string | null; everyone: string | null; seen: string[] };
export type Scope = "following" | "everyone";

export const placeIn = (memory: Memory, scope: Scope): Place => ({ line: memory[scope], seen: memory.seen });

export function withSeen(memory: Memory, id: string): Memory {
  if (memory.seen.includes(id)) return memory;
  return { ...memory, seen: [...memory.seen, id].sort().slice(-REMEMBER) };
}

/** You've got to the end, and this is the newest video there is. */
export function withLine(memory: Memory, scope: Scope, newest: string): Memory {
  const line = memory[scope];
  return line !== null && newest <= line ? memory : { ...memory, [scope]: newest };
}

/** What was stored, if it still makes sense. */
export function parseMemory(text: string | null): Memory {
  const id = (value: unknown) => (isUuid(value) ? value : null);
  try {
    const { following, everyone, seen } = (JSON.parse(text ?? "{}") ?? {}) as Record<string, unknown>;
    return { following: id(following), everyone: id(everyone), seen: Array.isArray(seen) ? seen.filter(isUuid).slice(-REMEMBER) : [] };
  } catch {
    return { following: null, everyone: null, seen: [] };
  }
}
