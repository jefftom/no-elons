import { calendarFile } from "@/lib/events";
import { isUuid } from "@/lib/ids";
import { getViewer } from "@/server/auth/viewer";
import { getPost } from "@/server/services/feeds";

/** An event as a file your calendar app can open. It has a reminder in it, which is more than a web page can promise. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const viewer = await getViewer();
  const post = isUuid(id) ? await getPost(id, viewer?.id ?? null) : null;
  if (post?.state !== "ok" || !post.event) return new Response("Not found", { status: 404 });
  const url = new URL(`/p/${post.id}`, process.env.PUBLIC_URL ?? "http://localhost:3000").toString();
  return new Response(calendarFile({ ...post.event, id: post.id, about: post.body, url }), {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'attachment; filename="event.ics"',
      // Someone who blocked its author gets nothing, so nothing in between may keep a copy.
      "Cache-Control": "private, no-store",
    },
  });
}
