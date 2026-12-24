import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { generateToken } from "@/server/auth/token";
import { db } from "@/server/db";
import { emailTokens, users } from "@/server/db/schema";
import type { Email } from "@/server/email";
import {
  cancelEmailChange,
  confirmationFor,
  confirmEmail,
  mustConfirmEmail,
  pendingEmail,
  requestConfirmation,
  requestEmailChange,
} from "@/server/services/email-address";
import { requestPasswordReset, resetPassword } from "@/server/services/password-reset";
import { createPost } from "@/server/services/posts";
import { authenticate, changePassword, createUser, getUserById } from "@/server/services/users";
import { dbAvailable, makeUser, truncateAll } from "./helpers";

const PASSWORD = "a-strong-password";
const GONE = /expired or was already used/;

describe.skipIf(!dbAvailable())("email addresses", () => {
  let inbox: Email[];
  beforeEach(async () => {
    await truncateAll();
    inbox = [];
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    delete (globalThis as { __noelonsEmail?: unknown }).__noelonsEmail;
  });

  const send = async (email: Email) => void inbox.push(email);
  const tokenIn = (email: Email) => /\/(?:confirm|reset)\/([a-z2-7]{32})\n/.exec(email.text)![1];
  const newcomer = (username = "newbie") => createUser({ username, displayName: "New", email: `${username}@example.com`, password: PASSWORD });
  const change = (userId: string, email: string, password = PASSWORD) => requestEmailChange(userId, { email, password }, { send });
  const emailOf = async (id: string) => (await getUserById(id))!.email;

  it("lets a new member post once they've confirmed, and not before", async () => {
    const u = await newcomer();
    const host = await makeUser();
    const post = await createPost(host.id, { body: "hello" });
    for (const input of [{ body: "hi" }, { body: "hi", replyToId: post }, { body: "hi", quoteOfId: post }]) {
      await expect(createPost(u.id, input)).rejects.toThrow(/Confirm your email/);
    }
    await requestConfirmation(u.id, { send });
    expect(inbox.map((m) => m.to)).toEqual(["newbie@example.com"]);
    const token = tokenIn(inbox[0]);
    expect(await confirmationFor(token)).toEqual({ email: "newbie@example.com", username: "newbie" });
    // Looking at the link, as a mail scanner would, isn't enough.
    await expect(createPost(u.id, { body: "hi" })).rejects.toThrow(/Confirm your email/);
    expect(mustConfirmEmail(await confirmEmail(token))).toBe(false);
    await expect(createPost(u.id, { body: "hi" })).resolves.toBeTruthy();
    await requestConfirmation(u.id, { send });
    expect(inbox).toHaveLength(1);
  });

  it("doesn't ask on a site that can't send email, or nobody could post", async () => {
    const u = await newcomer();
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SMTP_URL", "");
    delete (globalThis as { __noelonsEmail?: unknown }).__noelonsEmail;
    expect(mustConfirmEmail(u)).toBe(false);
    await expect(createPost(u.id, { body: "hi" })).resolves.toBeTruthy();
  });

  it("accepts any link still in date, once, and nothing made up", async () => {
    const u = await newcomer();
    await requestConfirmation(u.id, { send });
    await requestConfirmation(u.id, { send });
    const [first, second] = inbox.map(tokenIn);
    await confirmEmail(first);
    for (const bad of [first, second, generateToken(), "", "x"]) {
      expect(await confirmationFor(bad)).toBeNull();
      await expect(confirmEmail(bad)).rejects.toThrow(GONE);
    }
  });

  it("stops accepting a link after a day", async () => {
    const u = await newcomer();
    await requestConfirmation(u.id, { send });
    const [row] = await db.select().from(emailTokens);
    expect(Math.abs(row.expiresAt.getTime() - Date.now() - 24 * 3_600_000)).toBeLessThan(10_000);
    await db.update(emailTokens).set({ expiresAt: new Date(Date.now() - 1000) });
    await expect(confirmEmail(tokenIn(inbox[0]))).rejects.toThrow(GONE);
    expect((await getUserById(u.id))!.emailVerifiedAt).toBeNull();
  });

  it("moves to a new address only when that inbox says so, and warns the old one", async () => {
    const u = await makeUser();
    await change(u.id, " New@Example.com ");
    expect(inbox.map((m) => m.to)).toEqual(["new@example.com", u.email]);
    expect(inbox[1].text).toContain("/forgot");
    expect(inbox[1].text).not.toContain("new@example.com");
    expect(await emailOf(u.id)).toBe(u.email);
    expect(await pendingEmail(u.id)).toBe("new@example.com");
    await confirmEmail(tokenIn(inbox[0]));
    expect(await emailOf(u.id)).toBe("new@example.com");
    expect(await pendingEmail(u.id)).toBeNull();
    expect((await authenticate("new@example.com", PASSWORD))?.id).toBe(u.id);
    expect(await authenticate(u.email, PASSWORD)).toBeNull();
  });

  it("refuses a change without the password, to a taken address, or to nonsense", async () => {
    const [u, other] = [await makeUser(), await makeUser()];
    await expect(change(u.id, "new@example.com", "wrong-password")).rejects.toThrow(/password isn't right/);
    await expect(change(u.id, other.email)).rejects.toThrow(/already an account/);
    await expect(change(u.id, u.email)).rejects.toThrow(/already your email/);
    await expect(change(u.id, "nope")).rejects.toThrow(/doesn't look like/);
    expect(inbox).toHaveLength(0);
  });

  it("gives an address to whoever confirms it first", async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    await change(a.id, "shared@example.com");
    await change(b.id, "shared@example.com");
    const [ta, tb] = inbox.filter((m) => m.to === "shared@example.com").map(tokenIn);
    const results = await Promise.allSettled([confirmEmail(ta), confirmEmail(tb)]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(String((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason)).toMatch(/already an account/);
    expect(await db.$count(users, eq(users.email, "shared@example.com"))).toBe(1);
  });

  it("keeps only the latest change, and can be cancelled", async () => {
    const u = await makeUser();
    await change(u.id, "one@example.com");
    await change(u.id, "two@example.com");
    const to = (who: string) => tokenIn(inbox.find((m) => m.to === who)!);
    await expect(confirmEmail(to("one@example.com"))).rejects.toThrow(GONE);
    expect(await pendingEmail(u.id)).toBe("two@example.com");
    await cancelEmailChange(u.id);
    expect(await pendingEmail(u.id)).toBeNull();
    await expect(confirmEmail(to("two@example.com"))).rejects.toThrow(GONE);
    expect(await emailOf(u.id)).toBe(u.email);
  });

  it("lets a new member fix a typo, without writing to the stranger they typed", async () => {
    const u = await newcomer("typo");
    await requestConfirmation(u.id, { send });
    await change(u.id, "right@example.com");
    expect(inbox.map((m) => m.to)).toEqual(["typo@example.com", "right@example.com"]);
    await confirmEmail(tokenIn(inbox[1]));
    expect(await emailOf(u.id)).toBe("right@example.com");
    // The stranger's link can't take the account back to their inbox.
    await expect(confirmEmail(tokenIn(inbox[0]))).rejects.toThrow(GONE);
  });

  it("lets the real owner stop a hijacker's change by resetting or changing the password", async () => {
    for (const stop of ["reset", "change"]) {
      const u = await makeUser();
      await change(u.id, `thief-${stop}@example.com`);
      const theft = tokenIn(inbox.find((m) => m.to === `thief-${stop}@example.com`)!);
      if (stop === "reset") {
        await requestPasswordReset(u.email, { send });
        await resetPassword(tokenIn(inbox.at(-1)!), "taken-back-again");
      } else await changePassword(u.id, { current: PASSWORD, next: "taken-back-again" });
      await expect(confirmEmail(theft)).rejects.toThrow(GONE);
      expect(await emailOf(u.id)).toBe(u.email);
    }
  });

  it("counts a password reset as confirming, but only for the address it went to", async () => {
    const u = await newcomer();
    await requestPasswordReset(u.email, { send });
    await resetPassword(tokenIn(inbox[0]), "a-brand-new-one");
    expect((await getUserById(u.id))!.emailVerifiedAt).not.toBeNull();
  });

  it("keeps the two kinds of link apart", async () => {
    const u = await newcomer();
    await requestConfirmation(u.id, { send });
    await requestPasswordReset(u.email, { send });
    const [confirm, reset] = inbox.map(tokenIn);
    await expect(resetPassword(confirm, "a-brand-new-one")).rejects.toThrow(GONE);
    await expect(confirmEmail(reset)).rejects.toThrow(GONE);
  });

  it("says so when the mail can't be sent, and leaves nothing behind", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const u = await makeUser();
    const broken = async () => {
      throw new Error("mail server is down");
    };
    await expect(requestEmailChange(u.id, { email: "new@example.com", password: PASSWORD }, { send: broken })).rejects.toThrow(/couldn't send/);
    expect(await db.$count(emailTokens)).toBe(0);
  });
});
