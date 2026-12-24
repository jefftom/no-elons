import { getViewer } from "@/server/auth/viewer";
import { AppError } from "@/server/errors";
import { LIMITS_PER_ACTION, rateLimit } from "@/server/rate-limit";
import { getLinkPreview } from "@/server/services/links";
import { respond } from "../respond";

/**
 * The card for a link someone is typing into the composer. Not a Server
 * Action: those run one at a time, and a slow site would hold up "Post".
 */
export function POST(request: Request) {
  return respond(async () => {
    const viewer = await getViewer();
    if (!viewer) throw new AppError("Sign in to do that.", "forbidden");
    const { limit, windowMs } = LIMITS_PER_ACTION.linkPreview;
    if (!rateLimit(`link-preview:${viewer.id}`, limit, windowMs).ok) {
      throw new AppError("Slow down a little — try again in a few minutes.", "rate_limited");
    }
    const body: unknown = await request.json().catch(() => null);
    const url = body && typeof body === "object" && "url" in body ? body.url : null;
    if (typeof url !== "string") throw new AppError("Which link?");
    return { link: await getLinkPreview(url) };
  });
}
