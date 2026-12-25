"use server";

import { refresh } from "next/cache";
import { isUuid } from "@/lib/ids";
import type { EventInput } from "@/lib/validation";
import { getViewer } from "@/server/auth/viewer";
import { AppError } from "@/server/errors";
import { LIMITS_PER_ACTION, rateLimit } from "@/server/rate-limit";
import { cancelEvent, setGoing } from "@/server/services/events";
import { createPost, editPost } from "@/server/services/posts";
import { addLinkPreview } from "./add-link-preview";
import { fileBuffer, guarded, str, type ActionResult } from "./result";

async function setup(kind: "interact" | "newEvent" = "interact") {
  const viewer = await getViewer();
  if (!viewer) throw new AppError("Sign in to do that.", "forbidden");
  const { limit, windowMs } = LIMITS_PER_ACTION[kind];
  if (!rateLimit(`${kind}:${viewer.id}`, limit, windowMs).ok) throw new AppError("Slow down a little — try again in a few minutes.", "rate_limited");
  return viewer.id;
}

function requireId(id: unknown): string {
  if (!isUuid(id)) throw new AppError("That isn't available.", "not_found");
  return id;
}

const eventInput = (fd: FormData): EventInput => ({
  title: str(fd, "title"),
  place: str(fd, "place"),
  start: str(fd, "start"),
  end: str(fd, "end"),
  timeZone: str(fd, "timeZone"),
});

export async function createEventAction(fd: FormData): Promise<ActionResult<{ postId: string }>> {
  return guarded(async () => {
    const me = await setup("newEvent");
    const photo = await fileBuffer(fd.get("media"));
    const postId = await createPost(me, {
      body: str(fd, "body"),
      clubId: requireId(str(fd, "clubId")),
      event: eventInput(fd),
      media: photo ? [{ data: photo, alt: str(fd, "alt") }] : [],
    });
    await addLinkPreview(postId);
    return { postId };
  });
}

export async function editEventAction(fd: FormData): Promise<ActionResult<{ postId: string }>> {
  return guarded(async () => {
    const postId = requireId(str(fd, "postId"));
    const { linkChanged } = await editPost(await setup(), postId, { body: str(fd, "body"), event: eventInput(fd) });
    if (linkChanged) await addLinkPreview(postId);
    refresh();
    return { postId };
  });
}

export async function setGoingAction(postId: string, going: boolean): Promise<ActionResult> {
  return guarded(async () => {
    await setGoing(await setup(), requireId(postId), going === true);
    refresh();
  });
}

export async function cancelEventAction(postId: string): Promise<ActionResult> {
  return guarded(async () => {
    await cancelEvent(await setup(), requireId(postId));
    refresh();
  });
}
