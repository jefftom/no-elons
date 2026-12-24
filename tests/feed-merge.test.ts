import { describe, expect, it } from "vitest";
import { appendPage, findCaughtUp, mergeHead, reviveDates, visibleEntries, type FeedEntry, type FeedState } from "@/lib/feed-merge";
import { ToggleStore, countWithToggle } from "@/lib/toggle-store";

/** "f e d" → rows, newest first. Letters sort like UUIDv7s do: later means greater. */
const rows = (s: string): FeedEntry[] => s.split(" ").filter(Boolean).map((key) => ({ key, postId: key, authorId: "someone" }));
const feed = (s: string, cursor: string | null = null): FeedState => ({ entries: rows(s), cursor });
const keys = (s: FeedState) => s.entries.map((e) => e.key).join(" ");

describe("mergeHead", () => {
  it("keeps scrolled pages when a new post pushes one off the bottom of page one", () => {
    const merged = mergeHead(feed("e d c b a", "a"), feed("f e d", "d"));
    expect(keys(merged)).toBe("f e d c b a");
    expect(merged.cursor).toBe("a");
  });

  it("keeps the pushed-off row even if nothing else was loaded", () => {
    const merged = mergeHead(feed("e d c", "c"), feed("f e d", "d"));
    expect(keys(merged)).toBe("f e d c");
    expect(merged.cursor).toBe("c");
  });

  it("drops a deleted post instead of leaving a ghost", () => {
    expect(keys(mergeHead(feed("e d c b a"), feed("e c b")))).toBe("e c b a");
    // Page one was all we had, and the deletion pulled up a row we'd never seen.
    const merged = mergeHead(feed("e d c", "c"), feed("e d b", "b"));
    expect(keys(merged)).toBe("e d b");
    expect(merged.cursor).toBe("b");
  });

  it("starts over when so much is new that the pages no longer touch", () => {
    const merged = mergeHead(feed("c b a", "a"), feed("z y x", "x"));
    expect(keys(merged)).toBe("z y x");
    expect(merged.cursor).toBe("x");
  });

  it("never repeats a row that moved up (re-bookmarked, say)", () => {
    expect(keys(mergeHead(feed("e d c b a"), feed("a e d")))).toBe("a e d c b");
  });

  it("handles a head that came back empty", () => {
    expect(mergeHead(feed("c b a", "a"), feed("", null))).toEqual({ entries: [], cursor: null });
  });
});

describe("appendPage", () => {
  it("adds the next page and moves the cursor", () => {
    expect(appendPage(feed("e d", "d"), "d", feed("c b", "b"))).toEqual(feed("e d c b", "b"));
  });

  it("ignores a page that arrives after the feed has moved on", () => {
    const now = feed("z y", "y");
    expect(appendPage(now, "d", feed("c b", "b"))).toBe(now);
  });
});

describe("visibleEntries", () => {
  it("shows a post once however many people reposted it, across pages", () => {
    const entries: FeedEntry[] = [
      { key: "9", postId: "viral", authorId: "x", reposterId: "ann" },
      { key: "5", postId: "viral", authorId: "x", reposterId: "ben" },
      { key: "1", postId: "viral", authorId: "x" },
    ];
    expect(visibleEntries(entries).map((e) => e.key)).toEqual(["9"]);
  });

  it("a pinned post isn't repeated further down, but a repost of it still shows", () => {
    const entries: FeedEntry[] = [
      { key: "pinned-a", postId: "a", authorId: "me", pinned: true },
      { key: "7", postId: "a", authorId: "me", reposterId: "me" },
      { key: "3", postId: "b", authorId: "me" },
      { key: "1", postId: "a", authorId: "me" },
    ];
    expect(visibleEntries(entries).map((e) => e.key)).toEqual(["pinned-a", "7", "3"]);
  });
});

describe("findCaughtUp", () => {
  it("draws the line above the first row you'd already seen", () => {
    expect(findCaughtUp(rows("e d c b a"), "c", "me")).toEqual({ index: 2, news: true });
  });

  it("still works when the row you stopped at has been deleted", () => {
    expect(findCaughtUp(rows("e d b a"), "c", "me")).toEqual({ index: 2, news: true });
  });

  it("says there's no news when you're at the top", () => {
    expect(findCaughtUp(rows("c b a"), "c", "me")).toEqual({ index: -1, news: false });
  });

  it("doesn't count your own posts as news", () => {
    const entries = [{ key: "d", postId: "d", authorId: "me" }, ...rows("c b a")];
    expect(findCaughtUp(entries, "c", "me").news).toBe(false);
  });

  it("knows you're NOT caught up when the line is further down than we've loaded", () => {
    expect(findCaughtUp(rows("z y x"), "c", "me")).toEqual({ index: -1, news: true });
  });
});

describe("reviveDates", () => {
  it("restores timestamps and leaves people's words alone", () => {
    const iso = "2026-01-02T03:04:05.000Z";
    const parsed = JSON.parse(JSON.stringify({ createdAt: new Date(iso), editedAt: null, body: iso }), reviveDates);
    expect(parsed.createdAt).toEqual(new Date(iso));
    expect(parsed.editedAt).toBeNull();
    expect(parsed.body).toBe(iso);
  });
});

describe("ToggleStore", () => {
  it("forgets a failed like", () => {
    const s = new ToggleStore();
    s.want("p", "liked", true);
    expect(s.get("p")?.liked).toBe(true);
    s.fail("p", "liked", true);
    expect(s.get("p")?.liked).toBeUndefined();
  });

  it("falls back to what the server last confirmed, not to a stale render", () => {
    const s = new ToggleStore();
    s.want("p", "liked", true);
    s.settle("p", "liked", true);
    s.want("p", "liked", false);
    s.fail("p", "liked", false);
    expect(s.get("p")?.liked).toBe(true);
  });

  it("a late failure doesn't override a newer choice", () => {
    const s = new ToggleStore();
    s.want("p", "liked", true);
    s.want("p", "liked", false);
    s.fail("p", "liked", true);
    expect(s.get("p")?.liked).toBe(false);
  });

  it("adjusts counts only for what the server doesn't know yet", () => {
    expect(countWithToggle(4, false, true)).toBe(5);
    expect(countWithToggle(5, true, true)).toBe(5);
    expect(countWithToggle(5, true, false)).toBe(4);
    expect(countWithToggle(0, true, false)).toBe(0);
  });
});
