/** One-time links we email. Shared by password resets and address confirmation. */
import { and, eq, gt, lt } from "drizzle-orm";
import { db, type Executor } from "../db";
import { emailTokens } from "../db/schema";
import { generateToken, hashToken } from "./token";

export type LinkPurpose = (typeof emailTokens.$inferSelect)["purpose"];

/** Matches links of this kind that still work. */
export const liveLink = (purpose: LinkPurpose) => and(eq(emailTokens.purpose, purpose), gt(emailTokens.expiresAt, new Date()));

export async function createLink(
  exec: Executor,
  { ttlMs, ...link }: { userId: string; purpose: LinkPurpose; email: string; ttlMs: number },
): Promise<string> {
  const token = generateToken();
  await exec.insert(emailTokens).values({ ...link, id: hashToken(token), expiresAt: new Date(Date.now() + ttlMs) });
  return token;
}

/** Sends a link, and forgets it if it couldn't be sent. */
export async function deliverLink(token: string, send: () => Promise<void>): Promise<void> {
  try {
    await send();
  } catch (err) {
    await db.delete(emailTokens).where(eq(emailTokens.id, hashToken(token)));
    throw err;
  }
}

export async function sweepLinks(): Promise<void> {
  await db.delete(emailTokens).where(lt(emailTokens.expiresAt, new Date()));
}
