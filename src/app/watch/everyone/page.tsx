import { WatchEmpty } from "@/components/watch/empty";
import { WatchViewer } from "@/components/watch/viewer";
import { feedQuery } from "@/lib/feed-source";
import { getViewerInfo } from "@/server/auth/viewer";
import { watchFeed } from "@/server/services/feeds";

/** Every video people have posted for everyone, newest first. */
export default async function WatchEveryonePage() {
  const viewer = await getViewerInfo();
  const page = await watchFeed(viewer?.id ?? null, "everyone", null);
  if (!page.posts.length && !page.nextCursor) return <WatchEmpty />;
  return <WatchViewer key="everyone" viewer={viewer} page={page} query={feedQuery({ feed: "watch" })} scope="everyone" />;
}
