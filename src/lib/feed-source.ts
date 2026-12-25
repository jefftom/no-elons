/**
 * Names a feed so the browser can ask for its next page.
 *
 * Pages render the first page on the server; scrolling fetches the rest from
 * /api/feed. The query string is client-controlled, so parsing is strict and
 * every permission check happens again in `loadFeed`.
 */
import { CLUB_HANDLE_RE } from "./clubs";
import { isUuid } from "./ids";
import { MAX_TAG_CHARS, USERNAME_RE } from "./limits";

export type FeedSource =
  | { feed: "home" }
  | { feed: "everyone" }
  | { feed: "likes" }
  | { feed: "bookmarks" }
  | { feed: "profile"; user: string }
  | { feed: "replies"; user: string }
  | { feed: "tag"; tag: string }
  | { feed: "search"; q: string }
  | { feed: "list"; list: string }
  | { feed: "club"; club: string };

/** Feeds of photos or videos, drawn as a grid or full screen. */
export type GridSource =
  | { feed: "photos" }
  | { feed: "photos-following" }
  | { feed: "grid"; user: string }
  | { feed: "videos"; user: string }
  | { feed: "watch" }
  | { feed: "watch-following" };

export type AnySource = FeedSource | GridSource;

/** Feeds that offer a "new posts" pill. */
export type LiveSource = Extract<FeedSource, { feed: "home" | "everyone" }>;

export const MAX_QUERY_CHARS = 200;

export function feedQuery(source: AnySource): string {
  return new URLSearchParams(source).toString();
}

export function parseFeedSource(params: URLSearchParams): AnySource | null {
  const feed = params.get("feed");
  switch (feed) {
    case "home":
    case "everyone":
    case "likes":
    case "bookmarks":
    case "photos":
    case "photos-following":
    case "watch":
    case "watch-following":
      return { feed };
    case "profile":
    case "replies":
    case "grid":
    case "videos": {
      const user = params.get("user") ?? "";
      return USERNAME_RE.test(user) ? { feed, user } : null;
    }
    case "tag": {
      const tag = (params.get("tag") ?? "").toLowerCase().slice(0, MAX_TAG_CHARS);
      return tag ? { feed, tag } : null;
    }
    case "search": {
      const q = (params.get("q") ?? "").trim().slice(0, MAX_QUERY_CHARS);
      return q ? { feed, q } : null;
    }
    case "club": {
      const club = params.get("club") ?? "";
      return CLUB_HANDLE_RE.test(club) ? { feed, club } : null;
    }
    case "list": {
      const list = params.get("list");
      return isUuid(list) ? { feed, list } : null;
    }
    default:
      return null;
  }
}

const GRIDS: ReadonlySet<string> = new Set<GridSource["feed"]>(["photos", "photos-following", "grid", "videos", "watch", "watch-following"]);

export function isGridSource(source: AnySource): source is GridSource {
  return GRIDS.has(source.feed);
}

export function isLiveSource(source: AnySource): source is LiveSource {
  return source.feed === "home" || source.feed === "everyone";
}
