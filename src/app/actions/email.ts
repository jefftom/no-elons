"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { getViewer, requireViewer } from "@/server/auth/viewer";
import { AppError } from "@/server/errors";
import { LIMITS_PER_ACTION, rateLimit } from "@/server/rate-limit";
import { cancelEmailChange, confirmEmail, requestConfirmation, requestEmailChange } from "@/server/services/email-address";
import { guarded, str, type ActionResult } from "./result";

function limitEmails(userId: string) {
  const rl = rateLimit(`confirm-email:${userId}`, LIMITS_PER_ACTION.confirmEmail.limit, LIMITS_PER_ACTION.confirmEmail.windowMs);
  if (!rl.ok) throw new AppError(`That's a lot of emails. Try again in ${Math.ceil(rl.retryAfterSeconds / 60)} min.`, "rate_limited");
}

export async function resendConfirmationAction(_prev: ActionResult, _fd: FormData): Promise<ActionResult<{ sent?: boolean }>> {
  return guarded(async () => {
    const viewer = await requireViewer("/settings");
    limitEmails(viewer.id);
    await requestConfirmation(viewer.id);
    return { sent: true };
  });
}

export async function changeEmailAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return guarded(async () => {
    const viewer = await requireViewer("/settings");
    limitEmails(viewer.id);
    await requestEmailChange(viewer.id, { email: str(fd, "email"), password: str(fd, "password") });
    refresh();
  });
}

export async function cancelEmailChangeAction(): Promise<void> {
  const viewer = await requireViewer("/settings");
  await cancelEmailChange(viewer.id);
  refresh();
}

/** Works signed out: people often open mail on another device. */
export async function confirmEmailAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const result = await guarded(async () => {
    await confirmEmail(str(fd, "token"));
  });
  if (!result.ok) return result;
  redirect((await getViewer()) ? "/?confirmed=1" : "/login?confirmed=1");
}
