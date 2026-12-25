import type { FeedItem, PostView } from "@/server/views";
import type { Entry } from "./infinite";

/** Rows for <InfiniteFeed>. Not a client module: the server builds page one with it, the browser builds the rest. */
export function feedEntry(item: FeedItem, node: React.ReactNode): Entry {
  return {
    key: item.key,
    postId: item.post.id,
    authorId: item.post.author.id,
    reposterId: item.repostedBy?.id,
    topic: item.why?.kind === "topic" ? item.why.tag : undefined,
    club: item.why?.kind === "club" ? item.post.club?.id : undefined,
    pinned: item.pinned,
    node,
  };
}

export function gridEntry(post: PostView, node: React.ReactNode): Entry {
  return { key: post.id, postId: post.id, authorId: post.author.id, node };
}
