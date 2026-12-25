import { feedQuery, type FeedSource, type GridSource } from "@/lib/feed-source";
import type { GridPage } from "@/server/services/feeds";
import type { FeedPage } from "@/server/views";
import { EmptyState } from "./empty-state";
import { feedEntry, gridEntry } from "./feed-entry";
import { InfiniteFeed } from "./infinite-feed";
import { InfiniteGrid } from "./infinite-grid";
import { PhotoTile } from "./photo-grid";
import { PostCard } from "./post-card";
import type { ViewerInfo } from "./types";

type Common = {
  viewer: ViewerInfo | null;
  /** The page's own URL, for the "Older posts" and "Back to newest" links. */
  basePath: string;
  params?: Record<string, string>;
  /** Opened part-way down with ?cursor=… */
  hasCursor: boolean;
  empty?: React.ReactNode;
};

export function Feed({
  page,
  source,
  viewer,
  basePath,
  params,
  hasCursor,
  empty,
  live,
  caughtUp,
}: Common & { page: FeedPage; source: FeedSource; live?: boolean; caughtUp?: boolean }) {
  if (!page.items.length && !page.nextCursor && !hasCursor) return <>{empty ?? <EmptyState title="Nothing here yet" />}</>;
  const query = feedQuery(source);
  return (
    <InfiniteFeed
      key={query}
      head={page.items.map((item) => feedEntry(item, <PostCard item={item} viewer={viewer} />))}
      headCursor={page.nextCursor}
      query={query}
      viewer={viewer}
      basePath={basePath}
      params={params}
      hasCursor={hasCursor}
      live={live}
      caughtUp={caughtUp}
    />
  );
}

export function PhotoFeed({ page, source, viewer, basePath, params, hasCursor, empty }: Common & { page: GridPage; source: GridSource }) {
  if (!page.posts.length && !page.nextCursor && !hasCursor) return <>{empty ?? <EmptyState title="No photos yet" />}</>;
  const query = feedQuery(source);
  const hideCounts = viewer?.hideCounts ?? false;
  return (
    <InfiniteGrid
      key={query}
      head={page.posts.map((post) => gridEntry(post, <PhotoTile post={post} hideCounts={hideCounts} />))}
      headCursor={page.nextCursor}
      query={query}
      viewerId={viewer?.id ?? null}
      hideCounts={hideCounts}
      basePath={basePath}
      params={params}
      hasCursor={hasCursor}
      noun={source.feed === "videos" ? "videos" : "photos"}
    />
  );
}

export { EmptyState };
