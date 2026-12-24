/** Proving an email address is yours, and moving to a new one. */
import { and, desc, eq, ne, sql } from "drizzle-orm";
import { emailSchema, firstError } from "@/lib/validation";
import { createLink, deliverLink, liveLink, sweepLinks } from "../auth/email-links";
import { verifyPassword } from "../auth/password";
import { hashToken, isToken } from "../auth/token";
import { db } from "../db";
import { emailTokens, users } from "../db/schema";
import { canSendEmail, sendEmail, type Email } from "../email";
import { confirmAddressEmail, emailChangeRequestedEmail } from "../email/messages";
import { AppError, isUniqueViolation } from "../errors";
import { getUserById, type UserRow } from "./users";

const LINK_TTL_MS = 24 * 3_600_000;
const EXPIRED = "This link has expired or was already used. Ask for a new one in Settings.";
const TAKEN = "There's already an account with that email.";

type Options = { send?: (email: Email) => Promise<void> };

/** New members confirm their address before posting. A site that can't send email doesn't ask, or nobody could post. */
export function mustConfirmEmail(user: Pick<UserRow, "emailVerifiedAt">): boolean {
  return !user.emailVerifiedAt && canSendEmail();
}

async function sendLink(user: UserRow, email: string, send: (email: Email) => Promise<void>) {
  await sweepLinks();
  const token = await createLink(db, { userId: user.id, purpose: "confirm_email", email, ttlMs: LINK_TTL_MS });
  try {
    await deliverLink(token, () => send(confirmAddressEmail({ email, username: user.username }, token)));
  } catch (err) {
    console.error("[confirm email] couldn't send the link:", (err as Error).message);
    throw new AppError("We couldn't send that email. Try again in a few minutes.");
  }
}

/** Emails a link for the address already on the account. Earlier links keep working, in case they were only slow. */
export async function requestConfirmation(userId: string, { send = sendEmail }: Options = {}): Promise<void> {
  const user = await getUserById(userId);
  if (!user || user.emailVerifiedAt) return;
  await sendLink(user, user.email, send);
}

/** Nothing changes until the link sent to the new address is opened. */
export async function requestEmailChange(
  userId: string,
  input: { email: string; password: string },
  { send = sendEmail }: Options = {},
): Promise<void> {
  const parsed = emailSchema.safeParse(input.email);
  if (!parsed.success) throw new AppError(firstError(parsed.error));
  const email = parsed.data;
  const user = await getUserById(userId);
  if (!user || !(await verifyPassword(user.passwordHash, input.password))) throw new AppError("That password isn't right.", "forbidden");
  if (email === user.email) throw new AppError("That's already your email address.");
  const [taken] = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
  if (taken) throw new AppError(TAKEN, "conflict");

  await cancelEmailChange(userId);
  await sendLink(user, email, send);
  // Only to a confirmed address: an unconfirmed one may be a typo, and belong to a stranger.
  if (user.emailVerifiedAt) {
    await send(emailChangeRequestedEmail(user)).catch((err) => console.error("[email change] couldn't send the notice:", (err as Error).message));
  }
}

const changeOf = (userId: string) =>
  and(
    eq(emailTokens.userId, userId),
    eq(emailTokens.purpose, "confirm_email"),
    ne(emailTokens.email, sql`(select email from users where id = ${userId})`),
  );

export async function cancelEmailChange(userId: string): Promise<void> {
  await db.delete(emailTokens).where(changeOf(userId));
}

/** The new address waiting to be confirmed, if any. */
export async function pendingEmail(userId: string): Promise<string | null> {
  const [row] = await db
    .select({ email: emailTokens.email })
    .from(emailTokens)
    .where(and(changeOf(userId), liveLink("confirm_email")))
    .orderBy(desc(emailTokens.createdAt))
    .limit(1);
  return row?.email ?? null;
}

/** What a link would confirm. Looking doesn't confirm it: mail scanners open links too. */
export async function confirmationFor(token: string): Promise<{ email: string; username: string } | null> {
  if (!isToken(token)) return null;
  const [row] = await db
    .select({ email: emailTokens.email, username: users.username })
    .from(emailTokens)
    .innerJoin(users, eq(users.id, emailTokens.userId))
    .where(and(eq(emailTokens.id, hashToken(token)), liveLink("confirm_email")));
  return row ?? null;
}

export async function confirmEmail(token: string): Promise<UserRow> {
  if (!isToken(token)) throw new AppError(EXPIRED, "not_found");
  try {
    return await db.transaction(async (tx) => {
      const [used] = await tx.delete(emailTokens).where(and(eq(emailTokens.id, hashToken(token)), liveLink("confirm_email"))).returning();
      if (!used) throw new AppError(EXPIRED, "not_found");
      const [user] = await tx.update(users).set({ email: used.email, emailVerifiedAt: new Date() }).where(eq(users.id, used.userId)).returning();
      // Otherwise an older link could move the account back to an address you've left.
      await tx.delete(emailTokens).where(eq(emailTokens.userId, used.userId));
      return user;
    });
  } catch (err) {
    if (isUniqueViolation(err, "users_email_uq")) throw new AppError(TAKEN, "conflict");
    throw err;
  }
}
