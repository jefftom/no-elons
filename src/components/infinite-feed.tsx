"use client";

import { Fragment, useCallback } from "react";
import type { FeedItem } from "@/server/views";
import { CaughtUp, useCaughtUp } from "./caught-up";
import { feedEntry } from "./feed-entry";
import { FeedContext, FeedEnd, useInfinite, type Entry } from "./infinite";
import { NewPostsPill } from "./new-posts-pill";
import { PostCard } from "./post-card";
import type { ViewerInfo } from "./types";

/** A timeline: server-rendered first page, then as far down as you care to go. */
export function InfiniteFeed({
  head,
  headCursor,
  query,
  viewer,
  basePath,
  params,
  hasCursor,
  live = false,
  caughtUp = false,
}: {
  head: Entry[];
  headCursor: string | null;
  query: string;
  viewer: ViewerInfo | null;
  basePath: string;
  params?: Record<string, string>;
  hasCursor: boolean;
  /** Offer new posts as they arrive. */
  live?: boolean;
  /** Mark where you left off last time. */
  caughtUp?: boolean;
}) {
  const viewerId = viewer?.id ?? null;
  const toEntries = useCallback(
    (json: unknown) => (json as { items: FeedItem[] }).items.map((item) => feedEntry(item, <PostCard item={item} viewer={viewer} />)),
    [viewer],
  );
  const { entries, cursor, status, loadMore, context, memoryKey } = useInfinite({ head, headCursor, query, viewerId, toEntries });
  const marker = useCaughtUp(caughtUp && !hasCursor ? viewerId : null, entries, memoryKey);
  // From the head, not `entries`: this must be the newest row the server knows we have.
  const newest = head[0]?.key;

  return (
    <FeedContext value={context}>
      {live && !hasCursor && newest ? <NewPostsPill query={query} since={newest} hideCounts={viewer?.hideCounts ?? false} /> : null}
      <div className="divide-y divide-line">
        {entries.map((e, i) => (
          <Fragment key={e.key}>
            {i === marker.index ? <CaughtUp onSeen={marker.seen} /> : null}
            {e.node}
          </Fragment>
        ))}
      </div>
      <FeedEnd cursor={cursor} status={status} loadMore={loadMore} basePath={basePath} params={params} hasCursor={hasCursor} />
    </FeedContext>
  );
}
