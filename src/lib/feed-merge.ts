/**
 * Keeping an infinitely scrolled feed honest.
 *
 * The server owns the first page (the "head") and re-renders it whenever you
 * post, follow, or load new posts. The browser owns every page after it (the
 * "tail"). These functions stitch the two together without gaps, ghosts or
 * duplicates. They're pure so tests can poke at the corner cases.
 */

export type FeedEntry = {
  /** Unique per row: the post id, or the repost's own id. */
  key: string;
  postId: string;
  authorId: string;
  reposterId?: string;
  /** The followed hashtag that brought it into Home. */
  topic?: string;
  /** The club that brought it into Home. */
  club?: string;
  pinned?: boolean;
};

export type FeedState<E extends FeedEntry = FeedEntry> = {
  entries: E[];
  /** Where the next page starts. Null at the end of the feed. */
  cursor: string | null;
};

/**
 * Fit a fresh head onto what's already loaded.
 *
 * The head's last row tells us where it stops. If we already have that row,
 * everything we hold after it still follows on, so keep it. That includes rows
 * a new post just pushed off the bottom of page one. If we don't have it, the
 * two no longer touch (a page or more of new posts arrived), and gluing them
 * together would silently hide posts, so start again from the head.
 */
export function mergeHead<E extends FeedEntry>(loaded: FeedState<E>, head: FeedState<E>): FeedState<E> {
  const last = head.entries.at(-1);
  const joint = last ? loaded.entries.findIndex((e) => e.key === last.key) : -1;
  if (joint === -1) return head;
  const inHead = new Set(head.entries.map((e) => e.key));
  const tail = loaded.entries.slice(joint + 1).filter((e) => !inHead.has(e.key));
  return tail.length ? { entries: [...head.entries, ...tail], cursor: loaded.cursor } : head;
}

/** Add the page fetched from `from`. Ignored if the feed moved on while it was loading. */
export function appendPage<E extends FeedEntry>(loaded: FeedState<E>, from: string, page: FeedState<E>): FeedState<E> {
  if (loaded.cursor !== from) return loaded;
  const have = new Set(loaded.entries.map((e) => e.key));
  return { entries: [...loaded.entries, ...page.entries.filter((e) => !have.has(e.key))], cursor: page.cursor };
}

/**
 * The rows to draw. The server de-duplicates within a page (three friends
 * repost one thing: you see it once); this does the same across pages. A
 * pinned post hides its own later appearance, but not a repost of it.
 */
export function visibleEntries<E extends FeedEntry>(entries: E[]): E[] {
  const seen = new Set<string>();
  const pinned = new Set<string>();
  return entries.filter((e) => {
    if (e.pinned) {
      pinned.add(e.postId);
      return true;
    }
    if (seen.has(e.postId) || (pinned.has(e.postId) && !e.reposterId)) return false;
    seen.add(e.postId);
    return true;
  });
}

/**
 * Where "You're all caught up" goes: `index` is the first row that was already
 * there last time (ids sort by time), or -1 if there's nowhere to draw it.
 *
 * `news` says whether anything above the line is new to you. Your own posts
 * don't count. News without an index means the line is further down than we've
 * loaded, which is the opposite of being caught up.
 */
export function findCaughtUp(entries: FeedEntry[], line: string, viewerId: string): { index: number; news: boolean } {
  const rows = entries.filter((e) => !e.pinned);
  const news = rows.some((e) => e.key > line && (e.reposterId ?? e.authorId) !== viewerId);
  return { index: news ? entries.findIndex((e) => !e.pinned && e.key <= line) : -1, news };
}

const DATES = new Set(["createdAt", "editedAt", "startsAt", "endsAt"]);

/** Dates arrive from the API as ISO strings. Only these keys are dates; post text is never touched. */
export function reviveDates(key: string, value: unknown): unknown {
  return DATES.has(key) && typeof value === "string" ? new Date(value) : value;
}
