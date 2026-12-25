import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { hashPassword } from "@/server/auth/password";
import { db } from "@/server/db";
import { users } from "@/server/db/schema";
import { databaseReady } from "@/server/health";
import { checkSettings, DEMO_PASSWORD, isLocalHost, siteHost } from "@/server/settings";
import { staffWithDemoPassword } from "@/server/startup";
import { dbAvailable, makeUser, truncateAll } from "./helpers";

const live = {
  PUBLIC_URL: "https://noelons.example",
  DATABASE_URL: "postgres://app:s3cret@db.internal:5432/noelons",
  SMTP_URL: "smtps://user:hunter2@smtp.example.com",
  S3_ENDPOINT: "https://s3.example.com",
  S3_BUCKET: "photos",
  S3_ACCESS_KEY_ID: "key",
  S3_SECRET_ACCESS_KEY: "hush-hush",
};
const NO_BUCKET = { S3_ENDPOINT: "", S3_BUCKET: "", S3_ACCESS_KEY_ID: "", S3_SECRET_ACCESS_KEY: "" };

describe("production settings", () => {
  it("accepts a proper setup, and a trial run on your own computer", () => {
    expect(checkSettings(live)).toEqual({ problems: [], warnings: [] });
    for (const EMAIL_FROM of ["hi@noelons.example", "NoElons <hi@mail.noelons.example>", ""]) expect(checkSettings({ ...live, EMAIL_FROM }).problems).toEqual([]);
    const trial = checkSettings({ PUBLIC_URL: "http://localhost:3000", DATABASE_URL: "postgres://noelons:noelons@db:5432/noelons" });
    expect(trial.problems).toEqual([]);
    expect(trial.warnings.join()).toMatch(/your own computer/);
  });

  it.each([
    ["no address", { PUBLIC_URL: undefined }, /PUBLIC_URL is missing/],
    ["an empty address", { PUBLIC_URL: "" }, /PUBLIC_URL is missing/],
    ["not an address", { PUBLIC_URL: "noelons.example" }, /isn't a web address/],
    ["an odd kind of address", { PUBLIC_URL: "ftp://noelons.example" }, /isn't a web address/],
    ["half a bucket", { S3_SECRET_ACCESS_KEY: undefined }, /S3_SECRET_ACCESS_KEY is missing/],
    ["a bucket's name in the wrong place", { S3_ENDPOINT: "https://s3.example.com/photos" }, /should stop after the host name/],
    ["an address with a slash", { PUBLIC_URL: "https://noelons.example/" }, /just https:\/\/noelons\.example,/],
    ["an unencrypted address", { PUBLIC_URL: "http://noelons.example" }, /has to start with https/],
    ["no database", { DATABASE_URL: undefined }, /DATABASE_URL is missing/],
    ["another kind of database", { DATABASE_URL: "mysql://a:b@c/d" }, /start with postgres/],
    ["the example password", { DATABASE_URL: "postgres://noelons:noelons@db.internal/noelons" }, /example password/],
    ["rate limits switched off", { NOELONS_DISABLE_RATE_LIMIT: "1" }, /only for tests/],
    ["a broken mail server", { SMTP_URL: "smtp.example.com" }, /SMTP_URL isn't valid/],
    ["a broken sender", { EMAIL_FROM: "NoElons" }, /EMAIL_FROM isn't valid/],
    ["a sender that only reaches you", { EMAIL_FROM: "NoElons <onboarding@resend.dev>" }, /only delivers to you/],
    ["a broken number", { TRUST_PROXY_HOPS: "two" }, /TRUST_PROXY_HOPS/],
    ["zero connections", { DATABASE_POOL_MAX: "0" }, /DATABASE_POOL_MAX/],
  ])("refuses %s", (_name, change, message) => {
    const { problems } = checkSettings({ ...live, ...change });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(message);
  });

  it("warns about what's missing without refusing", () => {
    const { problems, warnings } = checkSettings({ ...live, ...NO_BUCKET, SMTP_URL: undefined });
    expect(problems).toEqual([]);
    expect(warnings).toHaveLength(2);
    expect(checkSettings({ ...live, ...NO_BUCKET, MEDIA_DIR: "/data/media" }).warnings.join()).toMatch(/only on this server's disk/);
    expect(checkSettings({ ...live, S3_ENDPOINT: "http://10.0.0.5:7070" }).warnings.join()).toMatch(/unencrypted/);
  });

  it("never prints a password", () => {
    const { problems, warnings } = checkSettings({ PUBLIC_URL: "nope", DATABASE_URL: "mysql://app:s3cret@db", SMTP_URL: "http://user:hunter2@smtp", S3_ENDPOINT: "nope", S3_SECRET_ACCESS_KEY: "hush-hush" });
    expect(problems).toHaveLength(5);
    expect([...problems, ...warnings].join()).not.toMatch(/s3cret|hunter2|hush/);
  });

  it("knows which databases are on this computer", () => {
    for (const h of ["localhost", "LOCALHOST", "127.0.0.1", "::1"]) expect(isLocalHost(h)).toBe(true);
    for (const h of ["db.internal", "localhost.example.com", "10.0.0.5", ""]) expect(isLocalHost(h)).toBe(false);
  });
});

describe("the database check", () => {
  it("says no when the database fails or takes too long, and recovers afterwards", async () => {
    expect(await databaseReady(1000, () => Promise.reject(new Error("down")))).toBe(false);
    expect(await databaseReady(20, () => new Promise(() => {}))).toBe(false);
    expect(await databaseReady(1000, async () => 1)).toBe(true);
  });

  it("asks once however many callers there are", async () => {
    const ask = vi.fn(async () => 1);
    expect(await Promise.all(Array.from({ length: 50 }, () => databaseReady(1000, ask)))).toEqual(Array(50).fill(true));
    expect(ask).toHaveBeenCalledTimes(1);
  });
});

describe.skipIf(!dbAvailable())("staff who still have the demo password", () => {
  beforeEach(truncateAll);

  it("finds them, and leaves members, suspended staff and changed passwords alone", async () => {
    const demo = await hashPassword(DEMO_PASSWORD);
    const [admin, member, suspended, changed] = [await makeUser("adm"), await makeUser("mem"), await makeUser("sus"), await makeUser("chg")];
    for (const u of [admin, member, suspended]) await db.update(users).set({ passwordHash: demo }).where(eq(users.id, u.id));
    for (const u of [admin, suspended, changed]) await db.update(users).set({ role: "admin" }).where(eq(users.id, u.id));
    await db.update(users).set({ suspendedAt: new Date() }).where(eq(users.id, suspended.id));
    expect(await staffWithDemoPassword()).toEqual([admin.username]);
    expect(await databaseReady()).toBe(true);
  });
});

describe("the site's address on the sign-up form", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("is this site's own, whatever that is", () => {
    vi.stubEnv("PUBLIC_URL", "https://social.example.org");
    expect(siteHost()).toBe("social.example.org");
    vi.stubEnv("PUBLIC_URL", undefined);
    expect(siteHost()).toBe("localhost:3000");
  });
});
