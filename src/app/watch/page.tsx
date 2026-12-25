import { WatchEmpty } from "@/components/watch/empty";
import { WatchViewer } from "@/components/watch/viewer";
import { feedQuery } from "@/lib/feed-source";
import { getViewerInfo } from "@/server/auth/viewer";
import { watchFeed } from "@/server/services/feeds";
import WatchEveryonePage from "./everyone/page";

/** Videos from the people you follow. Signed out, you follow nobody, so it's everyone's. */
export default async function WatchPage() {
  const viewer = await getViewerInfo();
  if (!viewer) return <WatchEveryonePage />;
  const page = await watchFeed(viewer.id, "following", null);
  if (!page.posts.length && !page.nextCursor) return <WatchEmpty following />;
  return <WatchViewer key="following" viewer={viewer} page={page} query={feedQuery({ feed: "watch-following" })} scope="following" />;
}
