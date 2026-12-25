"use client";

import { Fragment, useCallback } from "react";
import type { PostView } from "@/server/views";
import { gridEntry } from "./feed-entry";
import { FeedEnd, useInfinite, type Entry } from "./infinite";
import { PHOTO_GRID, PhotoTile } from "./photo-grid";

/** A grid of photos or videos, scrolling as far back as there are any. */
export function InfiniteGrid({
  head,
  headCursor,
  query,
  viewerId,
  hideCounts,
  basePath,
  params,
  hasCursor,
  noun,
}: {
  head: Entry[];
  headCursor: string | null;
  query: string;
  viewerId: string | null;
  hideCounts: boolean;
  basePath: string;
  params?: Record<string, string>;
  hasCursor: boolean;
  noun: "photos" | "videos";
}) {
  const toEntries = useCallback(
    (json: unknown) => (json as { posts: PostView[] }).posts.map((post) => gridEntry(post, <PhotoTile post={post} hideCounts={hideCounts} />)),
    [hideCounts],
  );
  const { entries, cursor, status, loadMore } = useInfinite({ head, headCursor, query, viewerId, toEntries });
  return (
    <>
      <div className={PHOTO_GRID}>
        {entries.map((e) => (
          <Fragment key={e.key}>{e.node}</Fragment>
        ))}
      </div>
      <FeedEnd cursor={cursor} status={status} loadMore={loadMore} basePath={basePath} params={params} hasCursor={hasCursor} noun={noun} />
    </>
  );
}
