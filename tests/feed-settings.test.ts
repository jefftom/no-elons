import { beforeEach, describe, expect, it } from "vitest";
import { describeFeed, isPlainFeed, mentionsAny, parseHiddenWords, parseTopic, PLAIN_FEED } from "@/lib/feed-settings";
import { sql } from "@/server/db";
import { exportUserData } from "@/server/services/export";
import { followTopic, followsTopic, getFeedSettings, limitedPeople, resetFeed, saveFeedSettings, setAmount, unfollowTopic, type FeedChoices } from "@/server/services/feed-settings";
import { homeFeed, loadFeed, newPosts } from "@/server/services/feeds";
import { createPost, deletePost, setRepost } from "@/server/services/posts";
import { block, follow, getRelationship, mute, unfollow } from "@/server/services/relationships";
import { dbAvailable, makeUser, png, truncateAll } from "./helpers";

describe("feed rules in words", () => {
  it("says what the plain Home is", () => {
    expect(isPlainFeed(PLAIN_FEED, [], [])).toBe(true);
    expect(describeFeed(PLAIN_FEED, [], [])).toEqual(["Posts from people you follow, and nothing else.", "A row at the top for what they put in Today, which is gone after 24 hours.", "Newest first. Nobody can pay to be in it, and nobody else can change it."]);
  });

  it("lists every rule that's on, and shortens long lists", () => {
    const settings = { ...PLAIN_FEED, reposts: false, links: false, topics: ["birding", "transit"], hiddenWords: ["a", "b", "c", "d", "e"] };
    const people = [
      { username: "ana", amount: "daily" as const },
      { username: "bo", amount: "no_reposts" as const },
      { username: "cy", amount: "no_reposts" as const },
    ];
    const lines = describeFeed(settings, people, []);
    expect(isPlainFeed(settings, [], [])).toBe(false);
    expect(isPlainFeed(PLAIN_FEED, [{ username: "ana", amount: "daily" }], [])).toBe(false);
    expect(lines).toEqual([
      "Posts from people you follow, plus anything tagged #birding or #transit.",
      "A row at the top for what they put in Today, which is gone after 24 hours.",
      "No reposts or posts with a link.",
      "One post a day from @ana.",
      "No reposts from @bo or @cy.",
      "Nothing that mentions “a”, “b”, “c” or 2 more.",
      "Newest first. Nobody can pay to be in it, and nobody else can change it.",
    ]);
    expect(isPlainFeed({ ...PLAIN_FEED, today: false }, [], [])).toBe(false);
    expect(describeFeed({ ...PLAIN_FEED, today: false }, [], [])[1]).toBe("No row for Today.");
    expect(isPlainFeed(PLAIN_FEED, [], ["Night Bakers"])).toBe(false);
    expect(describeFeed(PLAIN_FEED, [], ["Night Bakers"])[0]).toBe("Posts from people you follow, plus what’s posted in Night Bakers.");
    expect(describeFeed(settings, [], ["Night Bakers", "Tram Fans"])[0]).toBe(
      "Posts from people you follow, plus what’s posted in Night Bakers and Tram Fans, and anything tagged #birding or #transit.",
    );
  });

  it("reads topics the way posts do", () => {
    expect(parseTopic(" #Birding ")).toBe("birding");
    expect(parseTopic("שקיעה")).toBe("שקיעה");
    for (const bad of ["", "#", "123", "two words", "a-b", "https://example.com", "x".repeat(65)]) expect(parseTopic(bad), bad).toBeNull();
  });

  it("tidies hidden words", () => {
    expect(parseHiddenWords(" Spoilers \n#Election, season   finale,\n\nspoilers")).toEqual(["spoilers", "election", "season finale"]);
  });

  it("hides whole words, whatever the case, script or quote marks", () => {
    const hit = (word: string, text: string) => mentionsAny(parseHiddenWords(word))(text);
    expect(hit("cat", "My CAT.")).toBe(true);
    expect(hit("cat", "#cat pics")).toBe(true);
    expect(hit("cat", "cats and education")).toBe(false);
    expect(hit("season finale", "the season\nfinale!")).toBe(true);
    expect(hit("c++", "I like C++, sorry")).toBe(true);
    expect(hit("don't", "Don’t look")).toBe(true);
    expect(hit("élection", "ÉLECTION")).toBe(true);
    expect(hit("été", "répété")).toBe(false);
    expect(hit("選挙", "明日は選挙です")).toBe(true);
    expect(hit("🕷️", "look 🕷️!")).toBe(true);
    expect(hit(".*", "anything")).toBe(false);
    expect(hit("a-b (c) [d] /e|f", "see a-b (c) [d] /e|f")).toBe(true);
    expect(mentionsAny([])("anything")).toBe(false);
  });
});

const bodies = (page: { items: { post: { body: string } }[] }) => page.items.map((i) => i.post.body);
const at = (iso: string) => ({ createdAt: new Date(iso) });
const choose = (change: Partial<FeedChoices> = {}): FeedChoices => ({ today: true, reposts: true, replies: true, text: true, photos: true, videos: true, links: true, hiddenWords: "", ...change });

describe.skipIf(!dbAvailable())("a Home you control", () => {
  beforeEach(truncateAll);

  async function people() {
    const [me, friend, stranger] = [await makeUser("me"), await makeUser("friend"), await makeUser("stranger")];
    await follow(me.id, friend.id);
    return { me, friend, stranger };
  }

  it("leaves out reposts, replies and kinds of post you switch off, but never your own", async () => {
    const { me, friend, stranger } = await people();
    const photo = await createPost(stranger.id, { body: "their photo", media: [{ data: await png(), alt: "" }] }, at("2026-01-01T10:00:00Z"));
    await setRepost(friend.id, photo, true);
    const mine = await createPost(me.id, { body: "mine" }, at("2026-01-01T11:00:00Z"));
    await createPost(friend.id, { body: "reply", replyToId: mine }, at("2026-01-01T12:00:00Z"));
    await createPost(friend.id, { body: "words" }, at("2026-01-01T13:00:00Z"));
    await createPost(friend.id, { body: "see https://example.com/x" }, at("2026-01-01T14:00:00Z"));
    await createPost(friend.id, { body: "photo https://example.com/y", media: [{ data: await png("#123456"), alt: "" }] }, at("2026-01-01T15:00:00Z"));
    const home = async (change: Partial<FeedChoices>) => {
      await saveFeedSettings(me.id, choose(change));
      return bodies(await homeFeed(me.id, null)).sort();
    };
    const all = ["mine", "photo https://example.com/y", "reply", "see https://example.com/x", "their photo", "words"];
    expect(await home({})).toEqual(all);
    expect(await home({ reposts: false })).toEqual(all.filter((b) => b !== "their photo"));
    expect(await home({ replies: false })).toEqual(all.filter((b) => b !== "reply"));
    // A repost counts as the kind of post it shares.
    expect(await home({ photos: false })).toEqual(["mine", "reply", "see https://example.com/x", "words"]);
    expect(await home({ links: false })).toEqual(all.filter((b) => !b.startsWith("see")));
    expect(await home({ text: false, links: false })).toEqual(["mine", "photo https://example.com/y", "their photo"]);
    expect(await home({ text: false, photos: false, links: false })).toEqual(["mine"]);
    await expect(saveFeedSettings(me.id, choose({ text: false, photos: false, videos: false, links: false }))).rejects.toThrow("at least one kind");
  });

  it("adds posts from topics you follow, in time order, and says why each one is there", async () => {
    const { me, friend, stranger } = await people();
    await createPost(friend.id, { body: "friend 1" }, at("2026-01-01T10:00:00Z"));
    const heron = await createPost(stranger.id, { body: "heron #Birding #marsh" }, at("2026-01-01T11:00:00Z"));
    await createPost(friend.id, { body: "friend 2 #birding" }, at("2026-01-01T12:00:00Z"));
    await createPost(stranger.id, { body: "reply #birding", replyToId: heron }, at("2026-01-01T12:30:00Z"));
    await createPost(stranger.id, { body: "unrelated" }, at("2026-01-01T13:00:00Z"));
    await createPost(me.id, { body: "mine #birding" }, at("2026-01-01T14:00:00Z"));
    expect(bodies(await homeFeed(me.id, null))).toEqual(["mine #birding", "friend 2 #birding", "friend 1"]);

    expect(await followTopic(me.id, "#Birding")).toBe("birding");
    await followTopic(me.id, "marsh");
    const page = await homeFeed(me.id, null);
    expect(page.items.map((i) => [i.post.body, i.why])).toEqual([
      ["mine #birding", undefined],
      ["friend 2 #birding", { kind: "follow" }],
      ["heron #Birding #marsh", { kind: "topic", tag: "birding" }],
      ["friend 1", { kind: "follow" }],
    ]);
    expect(await followsTopic(me.id, "Birding")).toBe(true);
    // Nobody else's Home changes.
    expect(bodies(await homeFeed(friend.id, null))).toEqual(["friend 2 #birding", "friend 1"]);

    await unfollowTopic(me.id, "birding");
    expect((await homeFeed(me.id, null)).items[2].why).toEqual({ kind: "topic", tag: "marsh" });
    await mute(me.id, stranger.id);
    expect(bodies(await homeFeed(me.id, null))).not.toContain("heron #Birding #marsh");
  });

  it("keeps blocked and deleted posts out of topics", async () => {
    const { me, stranger } = await people();
    const other = await makeUser("other");
    await followTopic(me.id, "x1y");
    await createPost(stranger.id, { body: "blocked me #x1y" });
    const gone = await createPost(other.id, { body: "gone #x1y" });
    await createPost(other.id, { body: "still here #x1y" });
    await block(stranger.id, me.id);
    await deletePost(other.id, gone);
    expect(bodies(await homeFeed(me.id, null))).toEqual(["still here #x1y"]);
  });

  it("shows only the first post of the day from someone you asked to see less of", async () => {
    const { me, friend, stranger } = await people();
    const first = await createPost(friend.id, { body: "mon 1 #t" }, at("2026-01-05T00:00:01Z"));
    await createPost(friend.id, { body: "mon 2 #t" }, at("2026-01-05T23:59:58Z"));
    await setRepost(friend.id, await createPost(stranger.id, { body: "shared" }, at("2026-01-05T09:00:00Z")), true);
    await createPost(friend.id, { body: "tue 1" }, at("2026-01-06T00:00:01Z"));
    await createPost(friend.id, { body: "tue 2" }, at("2026-01-06T00:00:02Z"));
    await setAmount(me.id, friend.id, "daily");
    // Following a topic doesn't get around it.
    await followTopic(me.id, "t");
    expect(bodies(await homeFeed(me.id, null))).toEqual(["tue 1", "mon 1 #t"]);
    await deletePost(friend.id, first);
    expect(bodies(await homeFeed(me.id, null))).toEqual(["tue 1", "mon 2 #t"]);
    // It's the first post of a kind you see.
    await createPost(friend.id, { body: "wed words" }, at("2026-01-07T08:00:00Z"));
    await createPost(friend.id, { body: "wed https://example.com" }, at("2026-01-07T09:00:00Z"));
    await saveFeedSettings(me.id, choose({ text: false }));
    expect(bodies(await homeFeed(me.id, null))).toEqual(["wed https://example.com"]);
  });

  it("can drop one person's reposts, and forgets when you unfollow", async () => {
    const { me, friend, stranger } = await people();
    await setRepost(friend.id, await createPost(stranger.id, { body: "shared" }), true);
    await createPost(friend.id, { body: "own words" });
    await setAmount(me.id, friend.id, "no_reposts");
    expect(bodies(await homeFeed(me.id, null))).toEqual(["own words"]);
    expect((await getRelationship(me.id, friend.id)).amount).toBe("no_reposts");
    expect((await limitedPeople(me.id)).map((p) => [p.id, p.amount])).toEqual([[friend.id, "no_reposts"]]);
    await unfollow(me.id, friend.id);
    await follow(me.id, friend.id);
    expect((await getRelationship(me.id, friend.id)).amount).toBe("all");
    expect((await getRelationship(me.id, stranger.id)).amount).toBeNull();
    await expect(setAmount(me.id, stranger.id, "daily")).rejects.toThrow("Follow them first");
    await expect(setAmount(me.id, friend.id, "lots" as never)).rejects.toThrow("Pick how much");
  });

  it("checks hidden words against everything a post shows", async () => {
    const { me, friend, stranger } = await people();
    const quoted = await createPost(stranger.id, { body: "big spider news" });
    await createPost(friend.id, { body: "about a spider" });
    await createPost(friend.id, { body: "look", contentWarning: "Spider" });
    await createPost(friend.id, { body: "photo", media: [{ data: await png(), alt: "A spider on a leaf" }] });
    await createPost(friend.id, { body: "wow", quoteOfId: quoted });
    await createPost(friend.id, { body: "spiderweb" });
    await createPost(me.id, { body: "my spider" });
    await saveFeedSettings(me.id, choose({ hiddenWords: "spider" }));
    expect(bodies(await homeFeed(me.id, null))).toEqual(["my spider", "spiderweb"]);
  });

  it("scrolls through everything exactly once with every control on", async () => {
    const { me, friend, stranger } = await people();
    const chatty = await makeUser("chatty");
    await follow(me.id, chatty.id);
    await setAmount(me.id, chatty.id, "daily");
    await followTopic(me.id, "t");
    await followTopic(me.id, "u");
    await saveFeedSettings(me.id, choose({ hiddenWords: "hush", links: false }));
    const want: string[] = [];
    for (let i = 0; i < 40; i++) {
      const when = at(new Date(Date.UTC(2026, 0, 1, i * 6)).toISOString());
      const who = [friend, stranger, chatty, friend][i % 4];
      const body = i % 4 === 0 ? `f${i}` : i % 4 === 1 ? `s${i} #t #u` : i % 4 === 2 ? `c${i}` : `hush ${i}`;
      await createPost(who.id, { body }, when);
      if (i % 4 !== 3) want.unshift(body);
    }
    const got: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const page = await loadFeed({ feed: "home" }, me.id, cursor);
      got.push(...bodies(page));
      cursor = page.nextCursor;
      if (++pages === 1) {
        // Small pages must agree with big ones.
        const small: string[] = [];
        let c: string | null = null;
        do {
          const p = await homeFeed(me.id, c, 3);
          expect(p.items.length).toBeLessThanOrEqual(3);
          small.push(...bodies(p));
          c = p.nextCursor;
        } while (c);
        expect(small).toEqual(want);
      }
    } while (cursor && pages < 20);
    expect(got).toEqual(want);
  });

  it("keeps every newest-first index in the order queries ask for", async () => {
    // "DESC NULLS LAST" looks right but can't serve ORDER BY id DESC, and topics get 100 times slower.
    const rows = await sql`select indexname from pg_indexes where schemaname = 'public' and indexdef like '%NULLS LAST%'`;
    expect(rows.map((r) => r.indexname)).toEqual([]);
  });

  it("only offers new posts that would really show up", async () => {
    const { me, friend, stranger } = await people();
    const last = await createPost(friend.id, { body: "seen" });
    await followTopic(me.id, "t");
    await saveFeedSettings(me.id, choose({ hiddenWords: "hush" }));
    await createPost(friend.id, { body: "hush now" });
    await createPost(stranger.id, { body: "no topic" });
    expect((await newPosts({ feed: "home" }, me.id, last)).count).toBe(0);
    await createPost(stranger.id, { body: "on #t" });
    expect(await newPosts({ feed: "home" }, me.id, last)).toMatchObject({ count: 1, more: false });
  });

  it("keeps limits, exports your rules and resets to plain", async () => {
    const { me, friend } = await people();
    await followTopic(me.id, "birding");
    await setAmount(me.id, friend.id, "daily");
    await saveFeedSettings(me.id, choose({ reposts: false, hiddenWords: "spoilers" }));
    await expect(saveFeedSettings(me.id, choose({ hiddenWords: "x".repeat(51) }))).rejects.toThrow("50 characters");
    await expect(saveFeedSettings(me.id, choose({ hiddenWords: Array.from({ length: 101 }, (_, i) => `w${i}`).join("\n") }))).rejects.toThrow("up to 100");
    await expect(followTopic(me.id, "not a tag")).rejects.toThrow("hashtags");
    const mine = { today: true, reposts: false, replies: true, text: true, photos: true, videos: true, links: true, hiddenWords: ["spoilers"], topics: ["birding"] };
    expect(await getFeedSettings(me.id)).toEqual(mine);
    expect((await exportUserData(me.id, "https://example.com"))?.homeFeed).toEqual({ ...mine, people: [{ username: friend.username, amount: "daily" }] });

    for (let i = 1; i < 50; i++) await followTopic(me.id, `topic${i}`);
    await expect(followTopic(me.id, "onemore")).rejects.toThrow("up to 50");
    await followTopic(me.id, "birding"); // already following: still fine

    await resetFeed(me.id);
    expect(await getFeedSettings(me.id)).toEqual(PLAIN_FEED);
    expect(await limitedPeople(me.id)).toEqual([]);
    expect((await getRelationship(me.id, friend.id)).following).toBe(true);
  });
});
