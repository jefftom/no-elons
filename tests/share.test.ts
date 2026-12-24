import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/server/db";
import { users } from "@/server/db/schema";
import { getPost } from "@/server/services/feeds";
import { suspendUser } from "@/server/services/moderation";
import { createPost } from "@/server/services/posts";
import { getProfile } from "@/server/services/users";
import type { PostView, ProfileView } from "@/server/views";
import { initials } from "@/lib/colors";
import { postCard, profileCard, SITE_IMAGE } from "@/lib/share";
import { dbAvailable, makeUser, truncateAll } from "./helpers";

const author = { id: "1", username: "maya", displayName: "Maya", avatarUrl: "/media/a.webp", role: "user" as const };
const photo = { id: "m", url: "/media/p.webp", thumbUrl: "", width: 800, height: 600, alt: "A heron", color: "" };
const post = (change: Partial<PostView>) =>
  ({ id: "p1", author, body: "hello", contentWarning: null, createdAt: new Date(0), state: "ok", media: [], ...change }) as PostView;
const image = (card: { openGraph?: unknown }) => (card.openGraph as { images: Array<{ url: string }> }).images[0].url;

describe("share cards", () => {
  it("shows a post's words and photo", () => {
    expect(postCard(post({ media: [photo] }))).toMatchObject({
      title: "Maya: “hello”",
      description: "hello",
      alternates: { canonical: "/p/p1" },
      openGraph: { title: "Maya (@maya)", type: "article", images: [{ url: "/media/p.webp", width: 800, height: 600, alt: "A heron" }] },
      twitter: { card: "summary_large_image" },
    });
  });

  it("keeps everything behind a content warning out, photo included", () => {
    const card = postCard(post({ body: "the ending is a dream", contentWarning: "spoilers", media: [photo] }));
    expect(JSON.stringify(card)).not.toMatch(/dream|heron|p\.webp/);
    expect(card.description).toBe("Content warning: spoilers");
  });

  it("has something to say about a photo without words", () => {
    expect(postCard(post({ body: "", media: [photo] })).description).toBe("A heron");
    expect(postCard(post({ body: "", media: [{ ...photo, alt: "" }] })).description).toBe("A photo");
    expect(postCard(post({ body: "", media: [{ ...photo, alt: "" }, photo] })).description).toBe("2 photos");
  });

  it("says nothing about a post that can't be seen", () => {
    for (const p of [null, post({ state: "removed", body: "secret" })]) expect(postCard(p)).toEqual({ title: "Post", robots: { index: false } });
  });

  it("cuts long text without breaking an emoji", () => {
    const { description } = postCard(post({ body: "👩‍👩‍👧".repeat(300) }));
    expect(description).toBe(`${"👩‍👩‍👧".repeat(199)}…`);
  });

  it("uses the picture someone has, or ours", () => {
    const profile = { ...author, bio: "", suspended: false } as ProfileView;
    expect(image(profileCard(profile))).toBe("/media/a.webp");
    expect(profileCard(profile).description).toBe("Maya is on NoElons.");
    expect(image(profileCard({ ...profile, avatarUrl: null }))).toBe(SITE_IMAGE.url);
  });
});

describe("initials", () => {
  it.each([
    ["Maya Okafor", "MO"],
    ["maya", "MA"],
    ["Ana de la Cruz", "AC"],
    ["Crypto Gains 🚀🚀🚀", "CG"],
    ["🌈 Sam", "SA"],
    ["👩‍🚀🚀", "👩‍🚀"],
    ["Émile Zola", "ÉZ"],
    ["李 小龙", "李小"],
    ["(she) Kim", "SK"],
    ["7", "7"],
    ["", "?"],
  ])("%s", (name, expected) => expect(initials(name)).toBe(expected));
});

describe.skipIf(!dbAvailable())("a suspended account", () => {
  beforeEach(truncateAll);

  it("shows nothing its owner wrote or uploaded, except to moderators", async () => {
    const [mod, bad] = [await makeUser("mod"), await makeUser("bad")];
    await db.update(users).set({ role: "moderator" }).where(eq(users.id, mod.id));
    const theirs = { displayName: "SLUR name", bio: "SLUR bio", location: "SLUR place", website: "https://slur.example", avatarKey: "slur-a", bannerKey: "slur-b" };
    await db.update(users).set(theirs).where(eq(users.id, bad.id));
    const id = await createPost(bad.id, { body: "SLUR post" });
    expect(JSON.stringify(profileCard((await getProfile(bad.username))!))).toMatch(/SLUR bio/);

    await suspendUser(mod.id, bad.id, "hate", "");
    const profile = (await getProfile(bad.username))!;
    for (const seen of [profile, profileCard(profile), postCard(await getPost(id, null))]) expect(JSON.stringify(seen)).not.toMatch(/slur/i);
    expect(profile).toMatchObject({ suspended: true, displayName: bad.username });
    expect(profileCard(profile)).toMatchObject({ description: "This account is suspended.", robots: { index: false } });
    expect(await getProfile(bad.username, { showSuspended: true })).toMatchObject({ displayName: "SLUR name", bio: "SLUR bio" });
  });
});
