import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, sql as raw } from "drizzle-orm";
import { GET } from "@/app/media/[...key]/route";
import { PLAIN_FEED } from "@/lib/feed-settings";
import { LIMITS } from "@/lib/limits";
import { firstUnseen, PAPER_COLORS, timeLeft, TODAY_MS } from "@/lib/today";
import { getViewer } from "@/server/auth/viewer";
import { db, sql } from "@/server/db";
import { notifications, reports, todayPosts, users } from "@/server/db/schema";
import { exportUserData } from "@/server/services/export";
import { saveFeedSettings } from "@/server/services/feed-settings";
import { everyoneFeed, homeFeed } from "@/server/services/feeds";
import { dismissReport, openReports, removeToday, reportContent, restoreToday, suspendUser, transparencyLog, transparencyStats } from "@/server/services/moderation";
import { listNotifications, unreadCount } from "@/server/services/notifications";
import { block, follow, mute } from "@/server/services/relationships";
import { addToday, deleteToday, getToday, newestToday, setTodayLike, sweepToday, todayFeed, todayForModerators, todayOf } from "@/server/services/today";
import { createUser, deleteAccount, getUserById } from "@/server/services/users";
import { storage } from "@/server/storage";
import { dbAvailable, makeUser, PASSWORD, png, truncateAll } from "./helpers";

// Who's asking comes from a cookie, and there's no request here.
vi.mock("server-only", () => ({}));
vi.mock("@/server/auth/viewer", async (original) => ({ ...(await original<object>()), getViewer: vi.fn(async () => null) }));

const HOUR = 3_600_000;
const ago = (hours: number) => ({ createdAt: new Date(Date.now() - hours * HOUR) });

describe("Today's small print", () => {
  it("never promises longer than there is", () => {
    const now = new Date("2026-05-01T12:00:00Z");
    const inMs = (ms: number) => timeLeft(new Date(now.getTime() + ms), now);
    expect(inMs(TODAY_MS)).toBe("Gone in 24h");
    expect(inMs(TODAY_MS - 1)).toBe("Gone in 23h");
    expect(inMs(HOUR)).toBe("Gone in 1h");
    expect(inMs(HOUR - 1)).toBe("Gone in 59m");
    expect(inMs(20_000)).toBe("Gone in 1m");
    expect(inMs(0)).toBe("Gone");
  });

  it("starts at the first one you haven't seen, or the beginning", () => {
    expect(firstUnseen(["a", "b", "c"], undefined)).toBe(0);
    expect(firstUnseen(["a", "b", "c"], "a")).toBe(1);
    expect(firstUnseen(["a", "b", "c"], "c")).toBe(0);
    // What they saw last has gone since.
    expect(firstUnseen(["b", "c"], "a")).toBe(0);
  });

  it("has papers you can read white words on, all the way down", () => {
    const channel = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    const contrast = ([r, g, b]: number[]) => 1.05 / (0.2126 * channel(r / 255) + 0.7152 * channel(g / 255) + 0.0722 * channel(b / 255) + 0.05);
    const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    for (const [name, [from, to]] of Object.entries(PAPER_COLORS)) {
      for (let i = 0; i <= 10; i++) expect(contrast(rgb(from).map((v, c) => v + ((rgb(to)[c] - v) * i) / 10)), name).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe.skipIf(!dbAvailable())("Today", () => {
  beforeEach(truncateAll);
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  const words = (body: string) => ({ body });
  const shown = async (viewerId: string) => (await todayFeed(viewerId)).people.map((p) => [p.person.username, ...p.items.map((i) => i.body)]);
  const photoKey = async (id: string) => (await db.select({ key: todayPosts.photoKey }).from(todayPosts).where(eq(todayPosts.id, id)))[0]?.key ?? null;
  const exists = async (id: string) => (await db.$count(todayPosts, eq(todayPosts.id, id))) === 1;
  const backdate = (id: string, hours: number) => db.update(todayPosts).set({ expiresAt: raw`now() - ${`${hours} hours`}::interval` }).where(eq(todayPosts.id, id));

  async function friends() {
    const [me, ana, bo] = [await makeUser("me"), await makeUser("ana"), await makeUser("bo")];
    await follow(me.id, ana.id);
    await follow(me.id, bo.id);
    await db.delete(notifications); // about the follows
    return { me, ana, bo };
  }
  async function makeMod() {
    const mod = await makeUser("mod");
    await db.update(users).set({ role: "moderator" }).where(eq(users.id, mod.id));
    return mod;
  }

  it("shows who shared last first, each from the beginning, and only people you follow", async () => {
    const { me, ana, bo } = await friends();
    const stranger = await makeUser("stranger");
    await addToday(stranger.id, words("not for you"));
    await addToday(ana.id, words("ana morning"), ago(9));
    await addToday(bo.id, words("bo noon"), ago(5));
    expect(await shown(me.id)).toEqual([[bo.username, "bo noon"], [ana.username, "ana morning"]]);
    await addToday(ana.id, words("ana evening"), ago(1));
    await addToday(me.id, words("mine"), ago(3));
    expect(await shown(me.id)).toEqual([[ana.username, "ana morning", "ana evening"], [me.username, "mine"], [bo.username, "bo noon"]]);
    // On a profile, anyone signed in can see it.
    expect((await todayOf(me.id, stranger.username.toUpperCase()))?.items.map((i) => i.body)).toEqual(["not for you"]);
  });

  it("is gone after 24 hours, and never was a post", async () => {
    const { me, ana } = await friends();
    const old = await addToday(ana.id, words("yesterday #sunset"), ago(24.01));
    const fresh = await addToday(ana.id, words("nearly #sunset"), ago(23.9));
    expect(await shown(me.id)).toEqual([[ana.username, "nearly #sunset"]]);
    expect((await todayOf(me.id, ana.username))?.items.map((i) => i.id)).toEqual([fresh]);
    expect(await getToday(me.id, old)).toBeNull();
    expect(await newestToday(ana.id)).toBe(fresh);
    await expect(setTodayLike(me.id, old, true)).rejects.toThrow("already gone");
    await expect(deleteToday(ana.id, old)).rejects.toThrow("already gone");

    expect((await homeFeed(me.id, null)).items).toEqual([]);
    expect((await everyoneFeed(me.id, null)).items).toEqual([]);
    expect(await sql`select * from post_hashtags`).toHaveLength(0);
    expect((await getUserById(ana.id))?.postCount).toBe(0);
  });

  it("keeps blocked, muted and suspended people out of each other's way", async () => {
    const { me, ana, bo } = await friends();
    const id = await addToday(ana.id, words("hi"));
    await addToday(bo.id, words("yo"));
    await mute(me.id, bo.id);
    expect(await shown(me.id)).toEqual([[ana.username, "hi"]]);
    expect(await todayOf(me.id, bo.username)).toBeNull();

    await block(ana.id, me.id);
    expect(await shown(me.id)).toEqual([]);
    expect(await todayOf(me.id, ana.username)).toBeNull();
    expect(await getToday(me.id, id)).toBeNull();
    await expect(setTodayLike(me.id, id, true)).rejects.toThrow("already gone");

    const other = await makeUser("other");
    await follow(other.id, ana.id);
    expect(await shown(other.id)).toEqual([[ana.username, "hi"]]);
    await suspendUser((await makeMod()).id, ana.id, "spam", "");
    expect(await shown(other.id)).toEqual([]);
    expect(await todayOf(other.id, ana.username)).toBeNull();
    await expect(addToday(ana.id, words("again"))).rejects.toThrow("can't post right now");
  });

  it("leaves out what mentions your hidden words, but never your own", async () => {
    const { me, ana } = await friends();
    await addToday(ana.id, words("the finale!!"));
    await addToday(ana.id, { body: "", photo: await png(), alt: "A still from the finale" });
    await addToday(ana.id, { body: "wow", contentWarning: "finale spoilers" });
    await addToday(ana.id, words("breakfast"));
    await addToday(me.id, words("my finale thoughts"));
    await saveFeedSettings(me.id, { ...PLAIN_FEED, hiddenWords: "finale" });
    expect(await shown(me.id)).toEqual([[me.username, "my finale thoughts"], [ana.username, "breakfast"]]);
    // Going to look at someone in particular still shows everything, like their profile does.
    expect((await todayOf(me.id, ana.username))?.items).toHaveLength(4);
  });

  it("checks what goes in", async () => {
    const me = await makeUser();
    await expect(addToday(me.id, words("  \n "))).rejects.toThrow("Write something or add a photo.");
    await expect(addToday(me.id, words("x".repeat(LIMITS.todayChars + 1)))).rejects.toThrow("200 characters");
    await expect(addToday(me.id, words("a\n".repeat(LIMITS.todayLines) + "b"))).rejects.toThrow("10 lines");
    await expect(addToday(me.id, { body: "", photo: Buffer.from("not a photo") })).rejects.toThrow();
    const pending = await createUser({ username: "pending", displayName: "P", email: "p@example.com", password: PASSWORD });
    vi.stubEnv("SMTP_URL", "smtp://localhost:1");
    vi.stubEnv("EMAIL_FROM", "NoElons <hi@example.com>");
    await expect(addToday(pending.id, words("hi"))).rejects.toThrow("Confirm your email");
    vi.unstubAllEnvs();

    await addToday(me.id, { body: "ok", paper: "javascript:alert(1)" });
    expect((await todayOf(me.id, me.username))?.items[0].paper).toBe("coral");
    // Two at once can't both be the twentieth.
    for (let i = 0; i < LIMITS.todayAtOnce - 2; i++) await addToday(me.id, words(`${i}`));
    const last = await Promise.allSettled([addToday(me.id, words("a")), addToday(me.id, words("b"))]);
    expect(last.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    await expect(addToday(me.id, words("more"))).rejects.toThrow("the most at once");
  });

  it("tells only its author about a heart, once, and takes the news away with it", async () => {
    const { me, ana, bo } = await friends();
    const id = await addToday(ana.id, words("look"));
    await Promise.all([setTodayLike(me.id, id, true), setTodayLike(me.id, id, true), setTodayLike(bo.id, id, true)]);
    expect((await todayOf(me.id, ana.username))?.items[0].liked).toBe(true);
    const { items } = await listNotifications(ana.id, null);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ type: "today_like", today: { id, username: ana.username, body: "look" } });
    expect(items[0].actors.map((a) => a.id).sort()).toEqual([me.id, bo.id].sort());
    expect(await unreadCount(ana.id)).toBe(2);

    await setTodayLike(me.id, id, false);
    expect((await todayOf(me.id, ana.username))?.items[0].liked).toBe(false);
    expect(await unreadCount(ana.id)).toBe(1);
    // It expires, and so does the badge.
    await backdate(id, 0);
    expect(await unreadCount(ana.id)).toBe(0);
    expect((await listNotifications(ana.id, null)).items).toEqual([]);
    await setTodayLike(bo.id, id, false); // too late to matter, and not an error
  });

  it("tells people it mentions, unless they've blocked its author", async () => {
    const { me, ana, bo } = await friends();
    await block(bo.id, ana.id);
    await addToday(ana.id, { body: `with @${me.username} and @${bo.username} and @nobody_here`, contentWarning: "Food" });
    const { items } = await listNotifications(me.id, null);
    // The warning covers the words here too.
    expect(items).toMatchObject([{ type: "today_mention", today: { body: "", username: ana.username } }]);
    expect(await unreadCount(bo.id)).toBe(0);
  });

  it("deletes the photo with it, straight away", async () => {
    const { me, ana } = await friends();
    const id = await addToday(ana.id, { body: "", photo: await png("#336699", 3000, 2000), alt: "Blue" });
    const key = (await photoKey(id))!;
    expect((await todayOf(me.id, ana.username))?.items[0].photo).toMatchObject({ width: 1440, height: 960, alt: "Blue" });
    expect(await storage.get(key)).not.toBeNull();
    await setTodayLike(me.id, id, true);
    await expect(deleteToday(me.id, id)).rejects.toThrow("already gone");
    await deleteToday(ana.id, id);
    expect(await exists(id)).toBe(false);
    expect(await storage.get(key)).toBeNull();
    expect(await unreadCount(ana.id)).toBe(0);
  });

  it("only lets signed-in people load a photo, and only while it's up", async () => {
    const { me, ana, bo } = await friends();
    const mod = await makeMod();
    const load = async (key: string, userId?: string) => {
      vi.mocked(getViewer).mockResolvedValue(userId ? await getUserById(userId) : null);
      const res = await GET(new Request("http://x"), { params: Promise.resolve({ key: key.split("/") }) });
      return `${res.status} ${res.headers.get("Cache-Control")}`;
    };
    const id = await addToday(ana.id, { body: "", photo: await png() });
    const key = (await photoKey(id))!;
    await block(ana.id, bo.id);
    expect(await load(key)).toBe("404 no-store");
    expect(await load(key, me.id)).toBe("200 private, max-age=600");
    expect(await load(key, bo.id)).toBe("404 no-store");

    // Even with a CDN in front of everything else, this one is only ever asked for here.
    vi.spyOn(storage, "url").mockImplementation((k) => `https://cdn.example/${k}`);
    expect((await todayOf(me.id, ana.username))?.items[0].photo?.url).toBe(`/media/${key}`);

    // No copy outlives it.
    await db.update(todayPosts).set({ expiresAt: raw`now() + interval '1 minute'` }).where(eq(todayPosts.id, id));
    expect(await load(key, me.id)).toMatch(/^200 private, max-age=(59|60)$/);
    await backdate(id, 0);
    expect(await load(key, me.id)).toBe("404 no-store");
    expect(await load(key, ana.id)).toBe("404 no-store");
    expect(await load(key, mod.id)).toBe("200 private, no-store");
  });

  it("erases what has expired, an hour later, except what moderators still need", async () => {
    const { me, ana } = await friends();
    const mod = await makeMod();
    const put = async () => {
      const id = await addToday(ana.id, { body: "x", photo: await png() });
      return { id, key: (await photoKey(id))! };
    };
    const [up, justGone, longGone, reported, removed] = [await put(), await put(), await put(), await put(), await put()];
    await reportContent(me.id, { todayId: reported.id }, { rule: "harassment", details: "" });
    await removeToday(mod.id, removed.id, "spam", "");
    await backdate(justGone.id, 0.5);
    for (const t of [longGone, reported, removed]) await backdate(t.id, 2);

    expect(await sweepToday()).toBe(1);
    expect(await exists(longGone.id)).toBe(false);
    expect(await storage.get(longGone.key)).toBeNull();
    for (const t of [up, justGone, reported, removed]) {
      expect(await exists(t.id)).toBe(true);
      expect(await storage.get(t.key)).not.toBeNull();
    }

    // Dealt with, so there's no reason to keep it. The report outlives it.
    const [report] = await db.select().from(reports);
    await dismissReport(mod.id, report.id);
    await db.update(todayPosts).set({ removedAt: raw`now() - interval '31 days'` }).where(eq(todayPosts.id, removed.id));
    expect(await sweepToday()).toBe(2);
    expect(await db.select().from(reports)).toMatchObject([{ status: "dismissed", todayId: null }]);
  });

  it("goes on past a photo that won't delete, and past a full batch", async () => {
    const ana = await makeUser("ana");
    const stuck = await addToday(ana.id, { body: "", photo: await png() }, ago(30));
    await sql`insert into today_posts (id, author_id, body, paper, expires_at) select gen_random_uuid(), ${ana.id}, 'x', 'ink', now() - interval '3 hours' from generate_series(1, 230)`;
    vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = vi.spyOn(storage, "delete").mockRejectedValue(new Error("disk says no"));
    await sweepToday();
    expect(await exists(stuck)).toBe(true);
    expect(await db.$count(todayPosts)).toBe(1);
    broken.mockRestore();
    expect(await sweepToday()).toBe(1);
  });

  it("can be reported, removed with a public reason, and put back", async () => {
    const { me, ana, bo } = await friends();
    const mod = await makeMod();
    const id = await addToday(ana.id, { body: "rude", contentWarning: "Rude" });
    await setTodayLike(me.id, id, true);
    await expect(reportContent(ana.id, { todayId: id }, { rule: "harassment", details: "" })).rejects.toThrow();
    await reportContent(me.id, { todayId: id }, { rule: "harassment", details: "about me" });
    await reportContent(bo.id, { todayId: id }, { rule: "harassment", details: "" });
    // Deleting it doesn't get it past the moderators.
    const second = await addToday(ana.id, words("also rude"));
    await reportContent(me.id, { todayId: second }, { rule: "harassment", details: "" });
    await deleteToday(ana.id, second);
    expect(await getToday(me.id, second)).toBeNull();
    const queue = (await openReports(mod.id, null)).items;
    expect(queue.map((r) => [r.today?.item.body, r.today?.state, r.sameTargetCount])).toEqual([["rude", "up", 2], ["rude", "up", 2], ["also rude", "gone", 1]]);

    await expect(removeToday(me.id, id, "harassment", "")).rejects.toThrow();
    await removeToday(mod.id, id, "harassment", "Aimed at someone.");
    expect((await openReports(mod.id, null)).items).toHaveLength(1);
    expect(await todayOf(me.id, ana.username)).toBeNull();
    expect(await shown(me.id)).toEqual([]);
    expect(await newestToday(ana.id)).toBeNull();
    expect(await unreadCount(ana.id)).toBe(0);
    // Its author finds out what happened and why.
    expect((await todayOf(ana.id, ana.username))?.items).toMatchObject([{ id, removedFor: "harassment", body: "", contentWarning: null }]);
    expect((await todayForModerators([id])).get(id)).toMatchObject({ state: "removed", item: { body: "rude", contentWarning: "Rude" } });
    expect((await transparencyLog(null)).items[0]).toMatchObject({ action: "remove_today", subjectUsername: ana.username, rule: "harassment", publicNote: "Aimed at someone." });
    expect((await transparencyStats()).byRule).toEqual([{ rule: "harassment", n: 1 }]);
    await expect(removeToday(mod.id, id, "harassment", "")).rejects.toThrow("already removed");

    await restoreToday(mod.id, id, "Read it again.");
    expect((await todayOf(me.id, ana.username))?.items).toMatchObject([{ body: "rude", removedFor: null, liked: true }]);
    expect((await transparencyLog(null)).items[0]).toMatchObject({ action: "restore_today", publicNote: "Read it again." });
  });

  it("is in your export while it's up, and goes with your account", async () => {
    const { me, ana } = await friends();
    const mine = await addToday(me.id, { body: "mine", photo: await png(), alt: "Orange" });
    await addToday(me.id, words("old"), ago(25));
    const hers = await addToday(ana.id, words("hers"));
    await setTodayLike(me.id, hers, true);
    await setTodayLike(ana.id, mine, true);
    const data = await exportUserData(me.id, "https://example.com");
    expect(data?.today).toMatchObject([{ id: mine, body: "mine", photo: { alt: "Orange", url: expect.stringMatching(/^https:\/\/example\.com\/media\/t\//) } }]);
    expect(data?.likedInToday).toMatchObject([{ id: hers }]);

    const key = (await photoKey(mine))!;
    await deleteAccount(me.id, me.username, PASSWORD);
    expect(await exists(mine)).toBe(false);
    expect(await storage.get(key)).toBeNull();
    expect(await db.$count(notifications)).toBe(0);
  });
});
