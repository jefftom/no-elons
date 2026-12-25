import { after } from "next/server";
import { attachLinkPreview } from "@/server/services/links";

/**
 * Usually instant, because the composer already looked the link up. If not, give
 * it a moment to make it into this response, then let it finish behind it. The
 * post is already saved, so a slow or broken site can't hold it up.
 */
export async function addLinkPreview(postId: string) {
  const job = attachLinkPreview(postId).catch((err) => console.error("[link preview] couldn't attach", err));
  after(() => job);
  await Promise.race([job, new Promise((resolve) => setTimeout(resolve, 2_000))]);
}
