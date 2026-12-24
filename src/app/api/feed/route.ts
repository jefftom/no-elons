import type { NextRequest } from "next/server";
import { isGridSource, parseFeedSource } from "@/lib/feed-source";
import { parseCursor } from "@/lib/ids";
import { getViewer } from "@/server/auth/viewer";
import { AppError } from "@/server/errors";
import { loadFeed, loadGrid } from "@/server/services/feeds";
import { respond } from "../respond";

/** The next page of a feed, for infinite scroll. Page one is always server-rendered. */
export function GET(request: NextRequest) {
  return respond(async () => {
    const params = request.nextUrl.searchParams;
    const source = parseFeedSource(params);
    const cursor = parseCursor(params.get("cursor"));
    if (!source || !cursor) throw new AppError("That feed doesn't exist.");
    const viewerId = (await getViewer())?.id ?? null;
    return isGridSource(source) ? loadGrid(source, viewerId, cursor) : loadFeed(source, viewerId, cursor);
  });
}
