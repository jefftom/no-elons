/** Getting back into an account with an emailed link. */
import { and, count, eq, gt, lt } from "drizzle-orm";
import { firstError, newPasswordSchema } from "@/lib/validation";
import { hashPassword } from "../auth/password";
import { generateToken, hashToken, isToken } from "../auth/token";
import { db } from "../db";
import { emailTokens, users } from "../db/schema";
import { sendEmail, type Email } from "../email";
import { passwordResetEmail } from "../email/messages";
import { AppError } from "../errors";
import { findByIdentifier, setPassword, type UserRow } from "./users";

const LINK_TTL_MS = 60 * 60_000;
/**
 * Asking again doesn't cancel earlier links, and we stop at three live ones.
 * So a stranger who keeps asking can't flood your inbox, and can't lock you
 * out either: when we stop sending, you're holding links that work.
 */
const MAX_LIVE_LINKS = 3;

const EXPIRED = "This link has expired or was already used. Ask for a new one.";

const live = (now = new Date()) => and(eq(emailTokens.purpose, "password_reset"), gt(emailTokens.expiresAt, now));

/**
 * Emails a reset link if the account exists. The caller must not reveal
 * whether it did, nor wait for this before answering: how long it takes tells.
 */
export async function requestPasswordReset(
  identifier: string,
  { send = sendEmail }: { send?: (email: Email) => Promise<void> } = {},
): Promise<void> {
  const user = await findByIdentifier(identifier);
  if (!user) return;
  await db.delete(emailTokens).where(lt(emailTokens.expiresAt, new Date()));

  const token = generateToken();
  const id = hashToken(token);
  const issued = await db.transaction(async (tx) => {
    // One request at a time per account, or simultaneous ones could each count two and send a fourth.
    await tx.select({ id: users.id }).from(users).where(eq(users.id, user.id)).for("no key update");
    const [{ n }] = await tx.select({ n: count() }).from(emailTokens).where(and(eq(emailTokens.userId, user.id), live()));
    if (n >= MAX_LIVE_LINKS) return false;
    await tx.insert(emailTokens).values({
      id,
      userId: user.id,
      purpose: "password_reset",
      email: user.email,
      expiresAt: new Date(Date.now() + LINK_TTL_MS),
    });
    return true;
  });
  if (!issued) return;

  try {
    await send(passwordResetEmail(user, token));
  } catch (err) {
    // A link nobody received shouldn't count towards the limit.
    await db.delete(emailTokens).where(eq(emailTokens.id, id));
    throw err;
  }
}

/** Whose password this link resets, or null if it no longer works. Looking doesn't use it up: mail scanners open links too. */
export async function resetLinkOwner(token: string): Promise<{ username: string } | null> {
  if (!isToken(token)) return null;
  const [row] = await db
    .select({ username: users.username })
    .from(emailTokens)
    .innerJoin(users, and(eq(users.id, emailTokens.userId), eq(users.email, emailTokens.email)))
    .where(and(eq(emailTokens.id, hashToken(token)), live()));
  return row ?? null;
}

/** Uses up the link, sets the password and signs out every device. */
export async function resetPassword(token: string, password: string): Promise<UserRow> {
  const parsed = newPasswordSchema.safeParse(password);
  if (!parsed.success) throw new AppError(firstError(parsed.error));
  // Checked before hashing, which is slow on purpose, so made-up links are cheap to refuse.
  if (!(await resetLinkOwner(token))) throw new AppError(EXPIRED, "not_found");
  const passwordHash = await hashPassword(parsed.data);

  return db.transaction(async (tx) => {
    const [used] = await tx.delete(emailTokens).where(and(eq(emailTokens.id, hashToken(token)), live())).returning();
    if (!used) throw new AppError(EXPIRED, "not_found");
    const user = await setPassword(tx, used.userId, passwordHash);
    if (!user || user.email !== used.email) throw new AppError(EXPIRED, "not_found");
    return user;
  });
}
