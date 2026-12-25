import { beforeEach, describe, expect, it } from "vitest";
import { feedQuery, parseFeedSource, type AnySource, type FeedSource } from "@/lib/feed-source";
import { uuidv7 } from "@/lib/ids";
import { createList, addListMember } from "@/server/services/lists";
import { loadFeed, loadGrid, newPosts } from "@/server/services/feeds";
import { createPost, deletePost, setBookmark, setLike, setRepost } from "@/server/services/posts";
import { block, follow, mute } from "@/server/services/relationships";
import { eq } from "drizzle-orm";
import { db } from "@/server/db";
import { users } from "@/server/db/schema";
import { dbAvailable, makeUser, png, truncateAll } from "./helpers";

const parse = (q: string) => parseFeedSource(new URLSearchParams(q));

describe("parseFeedSource", () => {
  it("round-trips every feed", () => {
    const sources: AnySource[] = [
      { feed: "home" },
      { feed: "everyone" },
      { feed: "likes" },
      { feed: "bookmarks" },
      { feed: "profile", user: "maya" },
      { feed: "replies", user: "maya" },
      { feed: "tag", tag: "café" },
      { feed: "search", q: `"exact phrase" -not & more=1` },
      { feed: "list", list: uuidv7() },
      { feed: "club", club: "night_bakers" },
      { feed: "photos" },
      { feed: "photos-following" },
      { feed: "grid", user: "maya" },
      { feed: "videos", user: "maya" },
      { feed: "watch" },
      { feed: "watch-following" },
    ];
    for (const s of sources) expect(parse(feedQuery(s))).toEqual(s);
  });

  it("rejects anything else", () => {
    for (const q of ["", "feed=", "feed=admin", "feed=profile", "feed=profile&user=../x", "feed=list&list=1", "feed=club", "feed=club&club=../x", "feed=tag", "feed=search&q=+", "feed=__proto__"]) {
      expect(parse(q), q).toBeNull();
    }
  });
});

describe.skipIf(!dbAvailable())("loadFeed", () => {
  beforeEach(truncateAll);
  const ago = (minutes: number) => ({ createdAt: new Date(Date.now() - minutes * 60_000) });
  const top = "ffffffff-ffff-7fff-bfff-ffffffffffff";

  it("won't show private feeds to someone who's signed out", async () => {
    for (const feed of ["home", "likes", "bookmarks"] as const) {
      await expect(loadFeed({ feed }, null, top), feed).rejects.toMatchObject({ code: "forbidden" });
    }
    await expect(loadGrid({ feed: "photos-following" }, null, top)).rejects.toMatchObject({ code: "forbidden" });
  });

  it("likes and bookmarks are always the caller's own", async () => {
    const [me, other] = [await makeUser(), await makeUser()];
    const id = await createPost(other.id, { body: "nice" });
    await setLike(other.id, id, true);
    await setBookmark(other.id, id, true);
    expect((await loadFeed({ feed: "likes" }, me.id, null)).items).toEqual([]);
    expect((await loadFeed({ feed: "bookmarks" }, me.id, null)).items).toEqual([]);
  });

  it("keeps a private list private", async () => {
    const [owner, member, nosy] = [await makeUser(), await makeUser(), await makeUser()];
    await createPost(member.id, { body: "hello" });
    const list = await createList(owner.id, { name: "secret", description: "", isPrivate: true });
    await addListMember(owner.id, list, member.username);
    const source: FeedSource = { feed: "list", list };
    expect((await loadFeed(source, owner.id, null)).items).toHaveLength(1);
    await expect(loadFeed(source, nosy.id, null)).rejects.toMatchObject({ code: "not_found" });
    await expect(loadFeed(source, null, null)).rejects.toMatchObject({ code: "not_found" });
  });

  it("applies the profile page's rules: nothing across a block (either way) or from a suspended account", async () => {
    const [author, blocked, blocker] = [await makeUser(), await makeUser(), await makeUser()];
    await createPost(author.id, { body: "photo", media: [{ data: await png(), alt: "" }] });
    await block(author.id, blocked.id);
    await block(blocker.id, author.id);
    for (const viewer of [blocked.id, blocker.id]) {
      await expect(loadFeed({ feed: "profile", user: author.username }, viewer, top)).rejects.toMatchObject({ code: "not_found" });
      await expect(loadFeed({ feed: "replies", user: author.username }, viewer, top)).rejects.toMatchObject({ code: "not_found" });
      await expect(loadGrid({ feed: "grid", user: author.username }, viewer, top)).rejects.toMatchObject({ code: "not_found" });
    }
    expect((await loadGrid({ feed: "grid", user: author.username }, null, top)).posts).toHaveLength(1);
    await db.update(users).set({ suspendedAt: new Date() }).where(eq(users.id, author.id));
    await expect(loadFeed({ feed: "profile", user: author.username }, null, top)).rejects.toMatchObject({ code: "not_found" });
  });

  describe("newPosts", () => {
    it("counts what's arrived since, and who from", async () => {
      const [me, a, b, stranger] = [await makeUser(), await makeUser(), await makeUser(), await makeUser()];
      await follow(me.id, a.id);
      await follow(me.id, b.id);
      const seen = await createPost(a.id, { body: "seen" }, ago(10));
      expect(await newPosts({ feed: "home" }, me.id, seen)).toEqual({ count: 0, more: false, people: [] });

      await createPost(a.id, { body: "one" }, ago(3));
      const viral = await createPost(stranger.id, { body: "two" }, ago(2));
      await setRepost(b.id, viral, true);
      const home = await newPosts({ feed: "home" }, me.id, seen);
      expect(home).toMatchObject({ count: 2, more: false });
      expect(home.people.map((p) => p.id)).toEqual([b.id, a.id]);
      // Everyone shows originals only, so the repost isn't news there.
      expect((await newPosts({ feed: "everyone" }, null, seen)).people.map((p) => p.id)).toEqual([stranger.id, a.id]);
    });

    it("never announces a post you wouldn't be shown", async () => {
      const [me, friend, muted, stranger, suspended] = [await makeUser(), await makeUser(), await makeUser(), await makeUser(), await makeUser()];
      for (const u of [friend, muted, suspended]) await follow(me.id, u.id);
      const seen = await createPost(friend.id, { body: "seen" }, ago(10));
      const strangers = await createPost(stranger.id, { body: "not followed" }, ago(9));
      await createPost(friend.id, { body: "reply to a stranger", replyToId: strangers }, ago(8));
      await deletePost(friend.id, await createPost(friend.id, { body: "deleted" }, ago(7)));
      await createPost(muted.id, { body: "muted" }, ago(6));
      await mute(me.id, muted.id);
      await createPost(suspended.id, { body: "suspended" }, ago(5));
      await db.update(users).set({ suspendedAt: new Date() }).where(eq(users.id, suspended.id));
      expect((await newPosts({ feed: "home" }, me.id, seen)).count).toBe(0);
    });

    it("stops counting at a page", async () => {
      const me = await makeUser();
      const seen = await createPost(me.id, { body: "seen" }, ago(100));
      for (let i = 0; i < 27; i++) await createPost(me.id, { body: `p${i}` }, ago(50 - i));
      expect(await newPosts({ feed: "everyone" }, null, seen)).toMatchObject({ count: 25, more: true });
    });
  });
});
