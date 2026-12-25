import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { GET } from "@/app/api/feed/route";
import { feedQuery } from "@/lib/feed-source";
import { PLAIN_FEED } from "@/lib/feed-settings";
import { startingAt, uuidv7 } from "@/lib/ids";
import { parseMemory, placeIn, sortOut, withLine, withSeen, type Memory, type Place } from "@/lib/watch";
import { db } from "@/server/db";
import { clubs, follows, postMedia, posts, users } from "@/server/db/schema";
import { createClub } from "@/server/services/clubs";
import { saveFeedSettings } from "@/server/services/feed-settings";
import { loadGrid, photosFeed, profileGrid, profileVideos, watchFeed, type GridPage } from "@/server/services/feeds";
import { createPost, deletePost, setRepost } from "@/server/services/posts";
import { block, follow, mute } from "@/server/services/relationships";
import { dbAvailable, makeUser, png, truncateAll } from "./helpers";

vi.mock("server-only", () => ({}));
vi.mock("@/server/auth/viewer", async (original) => ({ ...(await original<object>()), getViewer: vi.fn(async () => null) }));

/** "f e d*" → videos, newest first; a star marks your own. Letters sort like ids do: later means greater. */
const clips = (s: string) => s.split(" ").filter(Boolean).map((x) => ({ id: x[0], author: { id: x[1] === "*" ? "me" : "someone" } }));
const ids = (list: { id: string }[]) => list.map((c) => c.id).join(" ");
/** `more`: there are older ones still to load. */
const sorted = (s: string, more: boolean, place: Partial<Place> = {}) => {
  const { fresh, rest, complete } = sortOut(clips(s), more ? clips(s).at(-1)!.id : null, { line: null, seen: [], ...place }, "me");
  return `${ids(fresh)} | ${ids(rest)}${complete ? " | done" : ""}`;
};

describe("what's new in Watch", () => {
  it("is everything, the first time", () => {
    expect(sorted("e d c", true)).toBe("e d c | ");
    expect(sorted("e d c", false)).toBe("e d c |  | done");
  });

  it("stops at the newest there was when you last got to the end", () => {
    expect(sorted("f e d c", true, { line: "d" })).toBe("f e | d c | done");
    expect(sorted("f e", true, { line: "d" }), "there may be more new ones to load").toBe("f e | ");
    expect(sorted("d c", true, { line: "d" }), "nothing new").toBe(" | d c | done");
    expect(sorted("f e c", true, { line: "d" }), "the one at the line was deleted").toBe("f e | c | done");
  });

  it("leaves out the ones you've watched, and your own", () => {
    expect(sorted("f e* d c", true, { line: "c", seen: ["f"] })).toBe("d | f e c | done");
    expect(sorted("f e", true, { seen: ["f", "e"] }), "keeps looking").toBe(" | f e");
  });

  it("is remembered separately for Following and Everyone, but watched is watched", () => {
    const [a, b, c] = [uuidv7(1), uuidv7(2), uuidv7(3)];
    let m: Memory = parseMemory(null);
    m = withSeen(m, b);
    expect(withSeen(m, b)).toBe(m);
    m = withLine(m, "following", b);
    expect(placeIn(m, "following")).toEqual({ line: b, seen: [b] });
    expect(placeIn(m, "everyone")).toEqual({ line: null, seen: [b] });
    expect(withLine(m, "following", a), "never goes back").toBe(m);
    expect(withLine(m, "following", c).following).toBe(c);
    expect(parseMemory(JSON.stringify(m))).toEqual(m);
  });

  it("forgets the oldest, and survives whatever's in storage", () => {
    let m = parseMemory(null);
    const all = Array.from({ length: 510 }, (_, i) => uuidv7(i + 1));
    for (const id of all) m = withSeen(m, id);
    expect(m.seen).toEqual(all.slice(10));
    for (const bad of ["", "null", "[]", "7", "{", '{"seen":5,"everyone":{},"following":"x"}', '{"seen":[1,null,"x"]}']) {
      expect(parseMemory(bad), bad).toEqual({ following: null, everyone: null, seen: [] });
    }
  });
});

it("a page can start with a post, not after it", () => {
  const id = uuidv7();
  expect(startingAt(id) > id).toBe(true);
  expect(startingAt("0190a0b0-0000-7000-8000-0000000000ff")).toBe("0190a0b0-0000-7000-8000-000000000100");
  expect(startingAt("0190a0b0-0000-7000-8fff-ffffffffffff")).toBe("0190a0b0-0000-7000-9000-000000000000");
});

describe.skipIf(!dbAvailable())("Watch", () => {
  beforeEach(truncateAll);
  let minute = 0;

  /** A post with a video, without converting one. Each is newer than the last. */
  async function video(author: string, body: string, extra: Partial<Parameters<typeof createPost>[1]> = {}): Promise<string> {
    const id = await createPost(author, { body, ...extra }, { createdAt: new Date(Date.now() - 1e8 + ++minute * 60_000) });
    await db.update(posts).set({ hasVideo: true, mediaCount: 1 }).where(eq(posts.id, id));
    await db.insert(postMedia).values({ postId: id, position: 0, storageKey: `${id}.webp`, thumbKey: `${id}.t.webp`, width: 9, height: 16, videoKey: `${id}.mp4`, videoMs: 1000 });
    return id;
  }
  const bodies = (page: GridPage) => page.posts.map((p) => p.body);

  it("has everyone's videos, or those from the people you follow, newest first", async () => {
    const [me, friend, stranger] = [await makeUser(), await makeUser(), await makeUser()];
    await follow(me.id, friend.id);
    const first = await video(friend.id, "friend 1");
    await video(stranger.id, "stranger");
    await video(me.id, "mine");
    await video(friend.id, "friend 2", { contentWarning: "loud" });
    await video(friend.id, "friend's reply", { replyToId: first });
    await createPost(friend.id, { body: "words" });
    await createPost(friend.id, { body: "photo", media: [{ data: await png(), alt: "" }] });
    await setRepost(friend.id, first, true);

    expect(bodies(await watchFeed(me.id, "following", null)), "not mine: I've seen it").toEqual(["friend's reply", "friend 2", "friend 1"]);
    const everyone = await watchFeed(null, "everyone", null);
    expect(bodies(everyone)).toEqual(["friend's reply", "friend 2", "mine", "stranger", "friend 1"]);
    expect(everyone.posts[1].contentWarning).toBe("loud");
    expect(everyone.posts[1].media[0].video?.url).toMatch(/\.mp4$/);
    expect(bodies(await photosFeed(null, "everyone", null)), "and photos stay apart").toEqual(["photo"]);
    expect(bodies(await profileGrid(friend.id, null, null))).toEqual(["photo"]);
    expect(bodies(await profileVideos(friend.id, null, null))).toEqual(["friend's reply", "friend 2", "friend 1"]);
  });

  it("never has one you shouldn't see", async () => {
    const [me, blocked, blocker, muted, suspended, friend] = await Promise.all(Array.from({ length: 6 }, () => makeUser()));
    for (const u of [blocked, blocker, muted, suspended, friend]) await follow(me.id, u.id);
    for (const u of [blocked, blocker, muted, suspended]) await video(u.id, "no");
    const handle = await createClub(friend.id, { handle: "film_club", name: "Film club", about: "For films.", rules: "" });
    const [club] = await db.select().from(clubs).where(eq(clubs.handle, handle));
    await video(friend.id, "in a club", { clubId: club.id });
    await deletePost(friend.id, await video(friend.id, "deleted"));
    await db.update(posts).set({ removedAt: new Date() }).where(eq(posts.id, await video(friend.id, "removed")));
    await video(friend.id, "yes");
    await block(me.id, blocked.id);
    await block(blocker.id, me.id);
    await mute(me.id, muted.id);
    await db.update(users).set({ suspendedAt: new Date() }).where(eq(users.id, suspended.id));
    // Blocking undoes a follow. Even if it didn't:
    await db.insert(follows).values([blocked, blocker].map((u) => ({ followerId: me.id, followeeId: u.id })));
    expect(bodies(await watchFeed(me.id, "following", null))).toEqual(["yes"]);
    expect(bodies(await watchFeed(me.id, "everyone", null))).toEqual(["yes"]);
  });

  it("leaves out words you've hidden from Home, in Following", async () => {
    const [me, friend] = [await makeUser(), await makeUser()];
    await follow(me.id, friend.id);
    for (const body of ["a spoiler for the finale", "the garden"]) await video(friend.id, body);
    const said = await video(friend.id, "listen to this");
    await db.update(postMedia).set({ captions: [{ from: 0, to: 900, text: "Big spoiler!" }] }).where(eq(postMedia.postId, said));
    await saveFeedSettings(me.id, { ...PLAIN_FEED, hiddenWords: "spoiler" });
    expect(bodies(await watchFeed(me.id, "following", null))).toEqual(["the garden"]);
    const one = await watchFeed(me.id, "following", null, 1);
    expect([bodies(one), one.nextCursor], "says there's more, even when this page has nothing").toEqual([[], said]);
    expect(await watchFeed(me.id, "everyone", null)).toMatchObject({ posts: { length: 3 } });
  });

  it("loads more by name, with the same checks as its pages", async () => {
    const [me, maker] = [await makeUser(), await makeUser("maker")];
    await follow(me.id, maker.id);
    const made: string[] = [];
    for (let i = 0; i < 5; i++) made.unshift(await video(maker.id, `v${5 - i}`));
    const one = await watchFeed(me.id, "following", null, 2);
    expect([bodies(one), one.nextCursor]).toEqual([["v1", "v2"], made[1]]);
    expect(bodies(await loadGrid({ feed: "watch-following" }, me.id, one.nextCursor))).toEqual(["v3", "v4", "v5"]);
    expect(bodies(await loadGrid({ feed: "watch" }, null, made[3]))).toEqual(["v5"]);
    const theirs = { feed: "videos", user: maker.username } as const;
    expect(bodies(await loadGrid(theirs, null, startingAt(made[2]))), "starts with the one you picked").toEqual(["v3", "v4", "v5"]);

    await expect(loadGrid({ feed: "watch-following" }, null, null)).rejects.toMatchObject({ code: "forbidden" });
    await block(maker.id, me.id);
    await expect(loadGrid(theirs, me.id, null)).rejects.toMatchObject({ code: "not_found" });

    const ask = async (query: string) => GET(new (await import("next/server")).NextRequest(`http://localhost/api/feed?${query}&cursor=${made[0]}`));
    const res = await ask(feedQuery({ feed: "watch" }));
    expect(bodies((await res.json()) as GridPage)).toEqual(["v2", "v3", "v4", "v5"]);
    expect((await ask(feedQuery({ feed: "watch-following" }))).ok).toBe(false);
  });

  it("finds them with its own index, however many other posts there are", async () => {
    const author = await makeUser();
    await db.execute(sql`insert into posts (id, author_id, body, has_video, media_count) select gen_random_uuid(), ${author.id}, 'x', n % 100 = 0, (n % 100 = 0)::int from generate_series(1, 20000) n`);
    await db.execute(sql`analyze posts`);
    const plan = await db.execute<{ "QUERY PLAN": string }>(sql`explain select id from posts where deleted_at is null and removed_at is null and has_video and repost_of_id is null and club_id is null order by id desc limit 26`);
    expect(plan.map((r) => r["QUERY PLAN"]).join("\n")).toContain("posts_videos_idx");
  });
});
