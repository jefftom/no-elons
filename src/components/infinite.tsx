"use client";

/**
 * Infinite scroll, shared by post feeds and photo grids.
 *
 * Page one is rendered on the server, with a plain link to page two in the
 * HTML for crawlers. As you near the end, later pages are fetched from
 * /api/feed and appended. What you've loaded is remembered per history entry,
 * so Back lands you on the post you left instead of the top.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, use, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LoaderCircle } from "lucide-react";
import { appendPage, mergeHead, reviveDates, visibleEntries, type FeedEntry, type FeedState } from "@/lib/feed-merge";

export type Entry = FeedEntry & { node: React.ReactNode };

/** Loaded feeds by history entry. Lives as long as the tab; the oldest are dropped first. */
const remembered = new Map<string, FeedState<Entry>>();
const REMEMBER = 10;

function remember(key: string, state: FeedState<Entry>) {
  remembered.delete(key);
  remembered.set(key, state);
  if (remembered.size > REMEMBER) remembered.delete(remembered.keys().next().value!);
}

/** Lets a post's menu take it (or its author) out of every loaded page right away. */
const FeedContext = createContext<{ remove: (gone: (e: FeedEntry) => boolean) => void } | null>(null);
export const useFeed = () => use(FeedContext);

type Status = "idle" | "loading" | "error";

export type InfiniteOptions = {
  /** Page one, from the server. A new array means the server re-rendered it. */
  head: Entry[];
  headCursor: string | null;
  /** Which feed this is: the query string for /api/feed (see lib/feed-source.ts). */
  query: string;
  viewerId: string | null;
  /** Turn an API response into rows. Must be stable. */
  toEntries: (json: unknown) => Entry[];
};

export function useInfinite({ head, headCursor, query, viewerId, toEntries }: InfiniteOptions) {
  // The same for Back/Forward, new for every fresh visit.
  const { bfcacheId } = useRouter();
  const memoryKey = `${bfcacheId}|${viewerId}|${query}`;

  const [state, setState] = useState<FeedState<Entry>>(() => {
    const fresh = { entries: head, cursor: headCursor };
    const before = remembered.get(memoryKey);
    return before ? mergeHead(before, fresh) : fresh;
  });
  const [status, setStatus] = useState<Status>("idle");

  const [lastHead, setLastHead] = useState(head);
  if (head !== lastHead) {
    setLastHead(head);
    setState(mergeHead(state, { entries: head, cursor: headCursor }));
    setStatus("idle");
  }

  useEffect(() => remember(memoryKey, state), [memoryKey, state]);

  const { cursor } = state;
  const inFlight = useRef<string | null>(null);
  const loadMore = useCallback(async () => {
    if (!cursor || inFlight.current === cursor) return;
    inFlight.current = cursor;
    setStatus("loading");
    try {
      const res = await fetch(`/api/feed?${query}&cursor=${cursor}`);
      if (!res.ok) throw new Error(`feed: ${res.status}`);
      const json = JSON.parse(await res.text(), reviveDates) as { nextCursor: string | null };
      const page = { entries: toEntries(json), cursor: json.nextCursor };
      setState((s) => appendPage(s, cursor, page));
      setStatus("idle");
    } catch {
      setStatus("error");
    } finally {
      inFlight.current = null;
    }
  }, [cursor, query, toEntries]);

  const remove = useCallback((gone: (e: FeedEntry) => boolean) => {
    setState((s) => ({ ...s, entries: s.entries.filter((e) => !gone(e)) }));
  }, []);
  const context = useMemo(() => ({ remove }), [remove]);
  const entries = useMemo(() => visibleEntries(state.entries), [state.entries]);

  return { entries, cursor, status, loadMore, context, memoryKey };
}

export { FeedContext };

/** The foot of a feed: loads the next page as it comes into view, or says you've reached the end. */
export function FeedEnd({
  cursor,
  status,
  loadMore,
  basePath,
  params = {},
  hasCursor,
  noun = "posts",
}: {
  cursor: string | null;
  status: Status;
  loadMore: () => void;
  basePath: string;
  params?: Record<string, string>;
  /** This page was opened part-way down (?cursor=…). */
  hasCursor: boolean;
  noun?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);

  // Re-created after every page, so a short page that doesn't fill the screen loads the next one too.
  useEffect(() => {
    const el = ref.current;
    if (!el || !cursor || status !== "idle") return;
    const io = new IntersectionObserver(([entry]) => entry.isIntersecting && loadMore(), { rootMargin: "1200px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [cursor, status, loadMore]);

  const href = (at?: string) => {
    const q = new URLSearchParams(at ? { ...params, cursor: at } : params).toString();
    return q ? `${basePath}?${q}` : basePath;
  };

  return (
    <div ref={ref} className="flex min-h-20 flex-col items-center justify-center gap-3 border-t border-line px-4 py-5 text-sm">
      {!cursor ? (
        <p className="text-muted">That&apos;s everything. You&apos;ve reached the very beginning ✨</p>
      ) : status === "error" ? (
        <p role="alert" className="flex items-center gap-3">
          Couldn&apos;t load more {noun}.
          <button type="button" onClick={loadMore} className="btn-outline">
            Try again
          </button>
        </p>
      ) : status === "loading" ? (
        <p role="status" className="flex items-center gap-2 text-muted">
          <LoaderCircle size={18} className="animate-spin text-accent" aria-hidden /> Loading older {noun}…
        </p>
      ) : (
        // What crawlers follow. People rarely see it, because the next page loads first.
        <Link href={href(cursor)} prefetch={false} className="btn-outline">
          Older {noun} ↓
        </Link>
      )}
      {hasCursor ? (
        <Link href={href()} className="btn-ghost">
          ↑ Back to newest
        </Link>
      ) : null}
    </div>
  );
}
