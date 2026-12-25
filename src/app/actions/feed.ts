"use server";

import { refresh } from "next/cache";
import type { Amount } from "@/lib/feed-settings";
import { isUuid } from "@/lib/ids";
import { getViewer } from "@/server/auth/viewer";
import { AppError } from "@/server/errors";
import { LIMITS_PER_ACTION, rateLimit } from "@/server/rate-limit";
import { followTopic, resetFeed, saveFeedSettings, setAmount, unfollowTopic, type FeedChoices } from "@/server/services/feed-settings";
import { guarded, type ActionResult } from "./result";

async function setup() {
  const viewer = await getViewer();
  if (!viewer) throw new AppError("Sign in to do that.", "forbidden");
  const rl = rateLimit(`interact:${viewer.id}`, LIMITS_PER_ACTION.interact.limit, LIMITS_PER_ACTION.interact.windowMs);
  if (!rl.ok) throw new AppError("Slow down a little — try again in a few minutes.", "rate_limited");
  return viewer;
}

export async function saveFeedAction(choices: FeedChoices): Promise<ActionResult> {
  return guarded(async () => {
    const viewer = await setup();
    // Arguments come from the browser, so nothing about their types is certain.
    await saveFeedSettings(viewer.id, {
      today: choices?.today === true,
      reposts: choices?.reposts === true,
      replies: choices?.replies === true,
      text: choices?.text === true,
      photos: choices?.photos === true,
      videos: choices?.videos === true,
      links: choices?.links === true,
      hiddenWords: String(choices?.hiddenWords ?? ""),
    });
    refresh();
  });
}

export async function followTopicAction(tag: string, on: boolean): Promise<ActionResult> {
  return guarded(async () => {
    const viewer = await setup();
    await (on ? followTopic(viewer.id, String(tag)) : unfollowTopic(viewer.id, String(tag)));
    refresh();
  });
}

export async function setAmountAction(userId: string, amount: Amount): Promise<ActionResult> {
  return guarded(async () => {
    const viewer = await setup();
    if (!isUuid(userId)) throw new AppError("That account doesn't exist.", "not_found");
    await setAmount(viewer.id, userId, amount);
    refresh();
  });
}

export async function resetFeedAction(): Promise<ActionResult> {
  return guarded(async () => {
    const viewer = await setup();
    await resetFeed(viewer.id);
    refresh();
  });
}
