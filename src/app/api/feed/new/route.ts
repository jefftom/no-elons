import type { NextRequest } from "next/server";
import { isLiveSource, parseFeedSource } from "@/lib/feed-source";
import { parseCursor } from "@/lib/ids";
import { getViewer } from "@/server/auth/viewer";
import { AppError } from "@/server/errors";
import { newPosts } from "@/server/services/feeds";
import { respond } from "../../respond";

/** "How many posts have arrived since this one?" Polled by the new-posts pill. */
export function GET(request: NextRequest) {
  return respond(async () => {
    const params = request.nextUrl.searchParams;
    const source = parseFeedSource(params);
    const since = parseCursor(params.get("since"));
    if (!source || !isLiveSource(source) || !since) throw new AppError("That feed doesn't exist.");
    return newPosts(source, (await getViewer())?.id ?? null, since);
  });
}
