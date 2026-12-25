"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { isUuid } from "@/lib/ids";
import { getViewer } from "@/server/auth/viewer";
import { AppError } from "@/server/errors";
import { LIMITS_PER_ACTION, rateLimit } from "@/server/rate-limit";
import { addToday, deleteToday, setTodayLike } from "@/server/services/today";
import { fileBuffer, guarded, str, type ActionResult } from "./result";

async function setup(kind: "post" | "interact") {
  const viewer = await getViewer();
  if (!viewer) throw new AppError("Sign in to do that.", "forbidden");
  const rl = rateLimit(`${kind}:${viewer.id}`, LIMITS_PER_ACTION[kind].limit, LIMITS_PER_ACTION[kind].windowMs);
  if (!rl.ok) throw new AppError("Slow down a little — try again in a few minutes.", "rate_limited");
  return viewer;
}

function requireId(id: unknown): string {
  if (!isUuid(id)) throw new AppError("That has already gone.", "not_found");
  return id;
}

export async function addTodayAction(fd: FormData): Promise<ActionResult> {
  const result = await guarded(async () => {
    const viewer = await setup("post");
    await addToday(viewer.id, {
      body: str(fd, "body"),
      contentWarning: str(fd, "contentWarning"),
      paper: str(fd, "paper"),
      photo: await fileBuffer(fd.get("photo")),
      alt: str(fd, "alt"),
    });
  });
  if (!result.ok) return result;
  redirect("/");
}

export async function deleteTodayAction(id: string): Promise<ActionResult> {
  return guarded(async () => {
    const viewer = await setup("interact");
    await deleteToday(viewer.id, requireId(id));
    refresh();
  });
}

export async function likeTodayAction(id: string, liked: boolean): Promise<ActionResult> {
  return guarded(async () => {
    const viewer = await setup("interact");
    await setTodayLike(viewer.id, requireId(id), liked === true);
  });
}
