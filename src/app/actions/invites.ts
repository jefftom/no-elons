"use server";

import { refresh } from "next/cache";
import { getViewer, requireModerator } from "@/server/auth/viewer";
import { AppError } from "@/server/errors";
import { rateLimit, LIMITS_PER_ACTION } from "@/server/rate-limit";
import { cancelInvite, createInvite, setSignupMode } from "@/server/services/signups";
import { isUuid } from "@/lib/ids";
import { guarded, str, type ActionResult } from "./result";

async function setup() {
  const viewer = await getViewer();
  if (!viewer) throw new AppError("Sign in to do that.", "forbidden");
  const rl = rateLimit(`interact:${viewer.id}`, LIMITS_PER_ACTION.interact.limit, LIMITS_PER_ACTION.interact.windowMs);
  if (!rl.ok) throw new AppError("Slow down a little — try again in a few minutes.", "rate_limited");
  return viewer;
}

export async function createInviteAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return guarded(async () => {
    const viewer = await setup();
    await createInvite(viewer.id, Number(str(fd, "people") || 1));
    refresh();
  });
}

export async function cancelInviteAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return guarded(async () => {
    const viewer = await setup();
    const id = str(fd, "id");
    if (!isUuid(id)) throw new AppError("That invite doesn't exist.", "not_found");
    await cancelInvite(viewer.id, id);
    refresh();
  });
}

export async function setSignupModeAction(_prev: ActionResult<{ saved?: boolean }>, fd: FormData): Promise<ActionResult<{ saved?: boolean }>> {
  return guarded(async () => {
    const admin = await requireModerator();
    await setSignupMode(admin.id, str(fd, "mode"));
    refresh();
    return { saved: true };
  });
}
