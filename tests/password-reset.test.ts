import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createSession, validateSessionToken } from "@/server/auth/session";
import { generateToken } from "@/server/auth/token";
import { db } from "@/server/db";
import { emailTokens, users } from "@/server/db/schema";
import type { Email } from "@/server/email";
import { requestPasswordReset, resetLinkOwner, resetPassword } from "@/server/services/password-reset";
import { authenticate, changePassword, deleteAccount } from "@/server/services/users";
import { dbAvailable, makeUser, truncateAll } from "./helpers";

const OLD = "a-strong-password";
const NEW = "an-even-better-one";
const GONE = /expired or was already used/;

describe.skipIf(!dbAvailable())("password reset", () => {
  let inbox: Email[];
  beforeEach(async () => {
    await truncateAll();
    inbox = [];
  });

  const send = async (email: Email) => void inbox.push(email);
  const request = (who: string) => requestPasswordReset(who, { send });
  const tokenIn = (email: Email) => /\/reset\/([a-z2-7]{32})\n/.exec(email.text)![1];
  const linkFor = async (who: string) => {
    await request(who);
    return tokenIn(inbox.at(-1)!);
  };
  const expireAll = () => db.update(emailTokens).set({ expiresAt: new Date(Date.now() - 1000) });

  it("gets you back in: new password works, old one doesn't, every device is signed out", async () => {
    const u = await makeUser();
    const other = await makeUser();
    const [mine, theirs] = [generateToken(), generateToken()];
    await createSession(mine, u.id);
    await createSession(theirs, other.id);

    const token = await linkFor(u.email);
    expect(inbox).toHaveLength(1);
    expect(inbox[0].to).toBe(u.email);
    expect(await resetLinkOwner(token)).toEqual({ username: u.username });

    expect((await resetPassword(token, NEW)).id).toBe(u.id);
    expect(await authenticate(u.username, OLD)).toBeNull();
    expect((await authenticate(u.username, NEW))?.id).toBe(u.id);
    expect(await validateSessionToken(mine)).toBeNull();
    expect(await validateSessionToken(theirs)).not.toBeNull();
    expect((await authenticate(other.username, OLD))?.id).toBe(other.id);
  });

  it("finds you by username, @username or email, in any case", async () => {
    const u = await makeUser();
    for (const who of [u.username.toUpperCase(), `@${u.username}`, ` ${u.email.toUpperCase()} `]) await request(who);
    expect(inbox.map((m) => m.to)).toEqual([u.email, u.email, u.email]);
  });

  it("says and does nothing when there's no such account", async () => {
    await expect(request("nobody@example.com")).resolves.toBeUndefined();
    expect(inbox).toHaveLength(0);
    expect(await db.$count(emailTokens)).toBe(0);
  });

  it("stores only a fingerprint of the link", async () => {
    const token = await linkFor((await makeUser()).email);
    const rows = await db.select().from(emailTokens);
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain(token);
  });

  it("works once, even when used twice at the same moment", async () => {
    const u = await makeUser();
    const token = await linkFor(u.email);
    const results = await Promise.allSettled([resetPassword(token, NEW), resetPassword(token, "somebody-elses-pick")]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    await expect(resetPassword(token, "a-third-password")).rejects.toThrow(GONE);
    expect(await resetLinkOwner(token)).toBeNull();
  });

  it("isn't used up by looking at it, or by a password that's too short", async () => {
    const u = await makeUser();
    const token = await linkFor(u.email);
    await resetLinkOwner(token);
    await expect(resetPassword(token, "short")).rejects.toThrow(/at least 10/);
    await resetPassword(token, NEW);
    expect(await authenticate(u.username, NEW)).not.toBeNull();
  });

  it("stops working after an hour", async () => {
    const u = await makeUser();
    const token = await linkFor(u.email);
    const [{ expiresAt }] = await db.select().from(emailTokens);
    expect(Math.abs(expiresAt.getTime() - Date.now() - 3_600_000)).toBeLessThan(10_000);
    await expireAll();
    expect(await resetLinkOwner(token)).toBeNull();
    await expect(resetPassword(token, NEW)).rejects.toThrow(GONE);
    expect(await authenticate(u.username, OLD)).not.toBeNull();
  });

  it("refuses made-up links", async () => {
    await linkFor((await makeUser()).email);
    for (const bad of [generateToken(), "", "x", "../../etc", "' or 1=1 --"]) {
      expect(await resetLinkOwner(bad)).toBeNull();
      await expect(resetPassword(bad, NEW)).rejects.toThrow(GONE);
    }
  });

  it("can't be used to flood an inbox, or to lock the owner out", async () => {
    const u = await makeUser();
    await Promise.all(Array.from({ length: 8 }, () => request(u.email)));
    expect(inbox).toHaveLength(3);
    // Every link we did send still works, the first as well as the last.
    for (const m of inbox) expect(await resetLinkOwner(tokenIn(m))).not.toBeNull();
    await resetPassword(tokenIn(inbox[0]), NEW);
    for (const m of inbox) expect(await resetLinkOwner(tokenIn(m))).toBeNull();
    await request(u.email);
    expect(inbox).toHaveLength(4);
  });

  it("forgets expired links, so they don't count or pile up", async () => {
    const u = await makeUser();
    for (let i = 0; i < 3; i++) await request(u.email);
    await expireAll();
    await request(u.email);
    expect(inbox).toHaveLength(4);
    expect(await db.$count(emailTokens)).toBe(1);
  });

  it("doesn't count a link that couldn't be sent", async () => {
    const u = await makeUser();
    const broken = async () => {
      throw new Error("mail server is down");
    };
    for (let i = 0; i < 4; i++) await expect(requestPasswordReset(u.email, { send: broken })).rejects.toThrow("down");
    expect(await db.$count(emailTokens)).toBe(0);
    await request(u.email);
    expect(inbox).toHaveLength(1);
  });

  it("dies when the password or the email address changes, or the account goes", async () => {
    const [a, b, c] = [await makeUser(), await makeUser(), await makeUser()];
    const [ta, tb, tc] = [await linkFor(a.email), await linkFor(b.email), await linkFor(c.email)];
    await changePassword(a.id, { current: OLD, next: NEW });
    await db.update(users).set({ email: "moved@example.com" }).where(eq(users.id, b.id));
    await deleteAccount(c.id, c.username, OLD);
    for (const token of [ta, tb, tc]) {
      expect(await resetLinkOwner(token)).toBeNull();
      await expect(resetPassword(token, "whoever-has-the-mail")).rejects.toThrow(GONE);
    }
    expect(await authenticate(a.username, NEW)).not.toBeNull();
    expect(await authenticate(b.username, OLD)).not.toBeNull();
  });

  it("doesn't get a suspended account back in", async () => {
    const u = await makeUser();
    const token = await linkFor(u.email);
    await db.update(users).set({ suspendedAt: new Date() }).where(eq(users.id, u.id));
    await resetPassword(token, NEW);
    await expect(authenticate(u.username, NEW)).rejects.toThrow(/suspended/);
  });
});
