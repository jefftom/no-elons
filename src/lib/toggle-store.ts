/** Optimistic on/off state, keyed by post. Pure logic behind `usePostToggles`. */

export type Toggles = { liked: boolean; reposted: boolean; bookmarked: boolean };
export type ToggleKind = keyof Toggles;

export class ToggleStore {
  /** What the UI shows: the last thing you asked for. */
  private wanted = new Map<string, Partial<Toggles>>();
  /** The last thing the server confirmed, to fall back to when a request fails. */
  private settled = new Map<string, Partial<Toggles>>();
  private listeners = new Set<() => void>();

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  get(key: string): Partial<Toggles> | undefined {
    return this.wanted.get(key);
  }

  want(key: string, kind: ToggleKind, on: boolean) {
    this.wanted.set(key, { ...this.wanted.get(key), [kind]: on });
    this.emit();
  }

  settle(key: string, kind: ToggleKind, on: boolean) {
    this.settled.set(key, { ...this.settled.get(key), [kind]: on });
  }

  /** Undo a failed request, unless you've since changed your mind again. */
  fail(key: string, kind: ToggleKind, on: boolean) {
    const current = this.wanted.get(key);
    if (current?.[kind] !== on) return;
    const next = { ...current };
    const confirmed = this.settled.get(key)?.[kind];
    if (confirmed === undefined) delete next[kind];
    else next[kind] = confirmed;
    this.wanted.set(key, next);
    this.emit();
  }

  private emit() {
    for (const fn of this.listeners) fn();
  }
}

/** The server's count, adjusted for a toggle it doesn't know about yet. */
export function countWithToggle(count: number, server: boolean, now: boolean): number {
  if (server === now) return count;
  return Math.max(0, count + (now ? 1 : -1));
}
