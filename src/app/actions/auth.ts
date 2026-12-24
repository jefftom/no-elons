"use server";

import { redirect } from "next/navigation";
import { after } from "next/server";
import { clientIp, endSession, startSession } from "@/server/auth/viewer";
import { canSendEmail } from "@/server/email";
import { AppError } from "@/server/errors";
import { rateLimit, LIMITS_PER_ACTION } from "@/server/rate-limit";
import { requestConfirmation } from "@/server/services/email-address";
import { requestPasswordReset, resetPassword } from "@/server/services/password-reset";
import { signUp } from "@/server/services/signups";
import { authenticate } from "@/server/services/users";
import { safeNextPath } from "@/lib/validation";
import { tellPasswordChanged } from "./password-changed";
import { guarded, str, type ActionResult } from "./result";

export async function signupAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const result = await guarded(async () => {
    const ip = await clientIp();
    const rl = rateLimit(`signup:${ip}`, LIMITS_PER_ACTION.signup.limit, LIMITS_PER_ACTION.signup.windowMs);
    if (!rl.ok) throw new AppError(`Too many sign-ups from here. Try again in ${Math.ceil(rl.retryAfterSeconds / 60)} min.`, "rate_limited");
    const user = await signUp(
      {
        username: str(fd, "username"),
        displayName: str(fd, "displayName"),
        email: str(fd, "email"),
        password: str(fd, "password"),
      },
      str(fd, "invite") || null,
    );
    await startSession(user.id);
    if (canSendEmail()) after(() => requestConfirmation(user.id).catch(() => {})); // Already logged, and Home offers to send it again.
  });
  if (!result.ok) return result;
  redirect("/?welcome=1");
}

export async function loginAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const identifier = str(fd, "identifier");
  const result = await guarded(async () => {
    const ip = await clientIp();
    const id = identifier.trim().toLowerCase();
    // Per IP+account, and per account from anywhere (so rotating IPs doesn't help a guesser).
    const rl = rateLimit(`login:${ip}:${id}`, LIMITS_PER_ACTION.login.limit, LIMITS_PER_ACTION.login.windowMs);
    const rlAccount = rateLimit(`login-account:${id}`, LIMITS_PER_ACTION.loginAccount.limit, LIMITS_PER_ACTION.loginAccount.windowMs);
    const blocked = !rl.ok ? rl : !rlAccount.ok ? rlAccount : null;
    if (blocked) throw new AppError(`Too many attempts. Try again in ${Math.ceil(blocked.retryAfterSeconds / 60)} min.`, "rate_limited");
    const user = await authenticate(identifier, str(fd, "password"));
    if (!user) throw new AppError("That username/email and password don't match.");
    await startSession(user.id);
  });
  if (!result.ok) return result;
  redirect(safeNextPath(str(fd, "next")));
}

export async function forgotPasswordAction(_prev: ActionResult, fd: FormData): Promise<ActionResult<{ sent?: boolean }>> {
  return guarded(async () => {
    const identifier = str(fd, "identifier").trim();
    if (!identifier) throw new AppError("Enter your username or email.");
    if (!canSendEmail()) throw new AppError("This site can't send email yet, so it can't reset passwords.");
    const { limit, windowMs } = LIMITS_PER_ACTION.forgotPassword;
    const rl = rateLimit(`forgot:${await clientIp()}`, limit, windowMs);
    if (!rl.ok) throw new AppError(`Too many requests. Try again in ${Math.ceil(rl.retryAfterSeconds / 60)} min.`, "rate_limited");
    // After the response, so neither the answer nor how long it takes shows whether the account exists.
    after(() => requestPasswordReset(identifier).catch((err) => console.error("[password reset] couldn't send the link:", (err as Error).message)));
    return { sent: true };
  });
}

export async function resetPasswordAction(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const result = await guarded(async () => {
    const { limit, windowMs } = LIMITS_PER_ACTION.resetPassword;
    const rl = rateLimit(`reset:${await clientIp()}`, limit, windowMs);
    if (!rl.ok) throw new AppError(`Too many attempts. Try again in ${Math.ceil(rl.retryAfterSeconds / 60)} min.`, "rate_limited");
    const user = await resetPassword(str(fd, "token"), str(fd, "password"));
    tellPasswordChanged(user);
    // If this browser was signed in, to this account or another, start clean.
    await endSession();
  });
  if (!result.ok) return result;
  redirect("/login?changed=1");
}

export async function logoutAction(): Promise<void> {
  await endSession();
  redirect("/");
}
