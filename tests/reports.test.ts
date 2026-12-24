import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/server/db";
import { reports, users } from "@/server/db/schema";
import type { Email } from "@/server/email";
import { alertModerators, dismissReport, openReports, removePost, reportContent, setRole, transparencyLog } from "@/server/services/moderation";
import { createPost } from "@/server/services/posts";
import { getUserById } from "@/server/services/users";
import { rulePriority, RULES } from "@/lib/rules";
import { dbAvailable, makeUser, truncateAll } from "./helpers";

describe.skipIf(!dbAvailable())("the moderation queue", () => {
  let inbox: Email[];
  beforeEach(async () => {
    await truncateAll();
    inbox = [];
  });
  const send = async (email: Email) => void inbox.push(email);

  async function moderator(role: "moderator" | "admin" = "moderator") {
    const u = await makeUser("mod");
    await setRole(u.username, role);
    return u;
  }
  async function reporting() {
    const [author, reporter] = [await makeUser("bad"), await makeUser("rep")];
    return (rule: string) => reportContent(reporter.id, { userId: author.id }, { rule, details: "" });
  }

  it("puts urgent reports first, then whoever has waited longest", async () => {
    const mod = await moderator();
    const report = await reporting();
    for (const rule of ["spam", "harassment", "spam", "csam", "hate", "violence"]) await report(rule);
    const { items } = await openReports(mod.id, null);
    expect(items.map((r) => r.rule)).toEqual(["csam", "violence", "harassment", "hate", "spam", "spam"]);
    expect(items.map((r) => r.urgent)).toEqual([true, true, false, false, false, false]);
    expect(items[4].createdAt.getTime()).toBeLessThanOrEqual(items[5].createdAt.getTime());
  });

  it("pages through all of them, once each, in the same order", async () => {
    const mod = await moderator();
    const report = await reporting();
    for (const rule of ["spam", "csam", "hate", "spam", "ncii", "hate", "privacy"]) await report(rule);
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page = await openReports(mod.id, cursor, 2);
      seen.push(...page.items.map((r) => r.id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen).toEqual((await openReports(mod.id, null)).items.map((r) => r.id));
    expect(new Set(seen).size).toBe(7);
    // A made-up or old-style cursor just starts from the top.
    for (const bad of ["9.x", "nonsense", seen[3], `1.${"z".repeat(36)}`]) expect((await openReports(mod.id, bad)).items).toHaveLength(7);
  });

  it("knows how urgent every rule is", () => {
    for (const r of RULES) expect([1, 2, 3]).toContain(r.priority);
    expect(RULES.filter((r) => r.priority === 1).map((r) => r.code)).toEqual(["violence", "privacy", "csam", "ncii"]);
    expect(rulePriority("something-retired")).toBe(3);
  });

  it("emails every active moderator, without saying what the report is about", async () => {
    const [mod, admin, suspended, unconfirmed] = [await moderator(), await moderator("admin"), await moderator(), await moderator()];
    await db.update(users).set({ suspendedAt: new Date() }).where(eq(users.id, suspended.id));
    await db.update(users).set({ emailVerifiedAt: null }).where(eq(users.id, unconfirmed.id));
    const [author, reporter] = [await makeUser("bad"), await makeUser("rep")];
    expect(await reportContent(reporter.id, { userId: author.id }, { rule: "violence", details: "secret details" })).toEqual({ urgent: true });
    await alertModerators({ send });
    expect(inbox.map((m) => m.to).sort()).toEqual([mod.email, admin.email].sort());
    for (const m of inbox) {
      expect(m.text).toContain("/admin");
      for (const word of ["secret details", author.username, reporter.username]) expect(m.text).not.toContain(word);
    }
  });

  it("doesn't call routine reports urgent", async () => {
    const report = await reporting();
    expect(await report("spam")).toEqual({ urgent: false });
    expect(await report("harassment")).toEqual({ urgent: false });
  });

  it("sends one alert per quarter of an hour, however many reports come in", async () => {
    await moderator();
    const report = await reporting();
    const at = (time: string) => new Date(`2026-12-24T${time}Z`);
    const reportAt = async (time: string) => {
      await report("violence");
      const [latest] = (await db.select().from(reports)).sort((a, b) => (a.id < b.id ? 1 : -1));
      await db.update(reports).set({ createdAt: at(time) }).where(eq(reports.id, latest.id));
      await alertModerators({ send, now: at(time) });
    };
    await reportAt("10:01:00");
    await reportAt("10:02:00");
    await reportAt("10:14:59");
    expect(inbox).toHaveLength(1);
    // Someone who keeps sending false ones can't keep the next window quiet.
    await reportAt("10:15:01");
    await reportAt("10:29:00");
    await reportAt("10:30:00");
    expect(inbox).toHaveLength(3);
  });

  it("still reaches the others when one moderator's mail fails", async () => {
    const [a, b] = [await moderator(), await moderator()];
    vi.spyOn(console, "error").mockImplementation(() => {});
    await (await reporting())("csam");
    await alertModerators({ send: async (m) => (m.to === a.email ? Promise.reject(new Error("full")) : send(m)) });
    expect(inbox.map((m) => m.to)).toEqual([b.email]);
    vi.restoreAllMocks();
  });
});

describe.skipIf(!dbAvailable())("staff roles", () => {
  beforeEach(truncateAll);

  it("publishes every change to who has moderator powers", async () => {
    const u = await makeUser();
    await setRole(`${u.username.toUpperCase()}`, "moderator");
    await setRole(u.username, "admin");
    await setRole(u.username, "user");
    const { items } = await transparencyLog(null);
    expect(items.map((e) => [e.action, e.subjectUsername, e.publicNote])).toEqual([
      ["revoke_role", u.username, "Went from an admin to a member."],
      ["grant_role", u.username, "Went from a moderator to an admin."],
      ["grant_role", u.username, "Went from a member to a moderator."],
    ]);
  });

  it("gives and takes away the powers themselves", async () => {
    const [u, author, reporter] = [await makeUser(), await makeUser(), await makeUser()];
    const id = await createPost(author.id, { body: "buy my coin" });
    await reportContent(reporter.id, { postId: id }, { rule: "spam", details: "" });
    await expect(openReports(u.id, null)).rejects.toThrow(/Moderators only/);
    await setRole(u.username, "moderator");
    const [report] = (await openReports(u.id, null)).items;
    await dismissReport(u.id, report.id);
    await setRole(u.username, "user");
    await expect(removePost(u.id, id, "spam", "")).rejects.toThrow(/Moderators only/);
  });

  it("logs nothing when nothing changes", async () => {
    const u = await makeUser();
    await expect(setRole(u.username, "user")).rejects.toThrow(/already a member/);
    await expect(setRole("nobody_here", "admin")).rejects.toThrow(/no account/);
    expect((await transparencyLog(null)).items).toHaveLength(0);
    expect((await getUserById(u.id))!.role).toBe("user");
  });
});
