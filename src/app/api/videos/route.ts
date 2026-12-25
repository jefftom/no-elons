import { getViewer } from "@/server/auth/viewer";
import { AppError } from "@/server/errors";
import { LIMITS_PER_ACTION, rateLimit } from "@/server/rate-limit";
import { startVideo } from "@/server/services/videos";
import { respond } from "../respond";

/**
 * Asks to send a video. The answer is where to send it (see [id]/route.ts).
 * These aren't Server Actions because those run one at a time, hold the whole
 * file in memory, and can't say how far they've got.
 */
export function POST(request: Request) {
  return respond(async () => {
    const viewer = await getViewer();
    if (!viewer) throw new AppError("Sign in to do that.", "forbidden");
    const { limit, windowMs } = LIMITS_PER_ACTION.video;
    if (!rateLimit(`video:${viewer.id}`, limit, windowMs).ok) throw new AppError("That's a lot of videos in one hour. Take a break and try again later.", "rate_limited");
    const body: unknown = await request.json().catch(() => null);
    const bytes = body && typeof body === "object" && "bytes" in body ? Number(body.bytes) : NaN;
    return { id: await startVideo(viewer.id, bytes) };
  });
}
