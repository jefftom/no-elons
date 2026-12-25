"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { isUuid } from "@/lib/ids";
import { getViewer } from "@/server/auth/viewer";
import { AppError } from "@/server/errors";
import { LIMITS_PER_ACTION, rateLimit } from "@/server/rate-limit";
import {
  createClub,
  handOverClub,
  joinClub,
  leaveClub,
  letBackIn,
  putBackPost,
  removeFromClub,
  setClubClosed,
  setClubInHome,
  setClubMod,
  takeOutPost,
  updateClub,
} from "@/server/services/clubs";
import { guarded, str, type ActionResult } from "./result";

async function setup(kind: "interact" | "newClub" = "interact") {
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

export async function createClubAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  let handle = "";
  const result = await guarded(async () => {
    handle = await createClub(await setup("newClub"), { name: str(fd, "name"), handle: str(fd, "handle"), about: str(fd, "about"), rules: str(fd, "rules") });
  });
  if (!result.ok) return result;
  redirect(`/clubs/${handle}`);
}

export async function updateClubAction(_prev: ActionResult, fd: FormData): Promise<ActionResult<{ saved?: boolean }>> {
  return guarded(async () => {
    await updateClub(await setup(), requireId(str(fd, "clubId")), { name: str(fd, "name"), about: str(fd, "about"), rules: str(fd, "rules") });
    refresh();
    return { saved: true };
  });
}

/** Everything else is one tap on a button. */
async function tap(run: (viewerId: string) => Promise<void>): Promise<ActionResult> {
  return guarded(async () => {
    await run(await setup());
    refresh();
  });
}

export async function joinClubAction(clubId: string, join: boolean): Promise<ActionResult> {
  return tap((me) => (join === true ? joinClub : leaveClub)(me, requireId(clubId)));
}

export async function setClubInHomeAction(clubId: string, inHome: boolean): Promise<ActionResult> {
  return tap((me) => setClubInHome(me, requireId(clubId), inHome === true));
}

export async function setClubClosedAction(clubId: string, closed: boolean): Promise<ActionResult> {
  return tap((me) => setClubClosed(me, requireId(clubId), closed === true));
}

export async function removeFromClubAction(clubId: string, userId: string): Promise<ActionResult> {
  return tap((me) => removeFromClub(me, requireId(clubId), requireId(userId)));
}

export async function letBackInAction(clubId: string, userId: string): Promise<ActionResult> {
  return tap((me) => letBackIn(me, requireId(clubId), requireId(userId)));
}

export async function setClubModAction(clubId: string, userId: string, on: boolean): Promise<ActionResult> {
  return tap((me) => setClubMod(me, requireId(clubId), requireId(userId), on === true));
}

export async function handOverClubAction(clubId: string, userId: string): Promise<ActionResult> {
  return tap((me) => handOverClub(me, requireId(clubId), requireId(userId)));
}

export async function takeOutPostAction(postId: string, note: string): Promise<ActionResult> {
  return tap((me) => takeOutPost(me, requireId(postId), String(note ?? "")));
}

export async function putBackPostAction(postId: string): Promise<ActionResult> {
  return tap((me) => putBackPost(me, requireId(postId)));
}
