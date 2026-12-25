import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/server/db";
import { posts, users } from "@/server/db/schema";
import { getPost } from "@/server/services/feeds";
import { suspendUser } from "@/server/services/moderation";
import { createPost, setRepost } from "@/server/services/posts";
import { getProfile } from "@/server/services/users";
import type { PostView, ProfileView } from "@/server/views";
import { initials } from "@/lib/colors";
import { postCard, profileCard, SITE_IMAGE } from "@/lib/share";
import { getViewerInfo } from "@/server/auth/viewer";
import { generateMetadata as postMetadata } from "@/app/(app)/p/[id]/page";
import { generateMetadata as profileMetadata } from "@/app/(app)/u/[username]/layout";
import { dbAvailable, makeUser, truncateAll } from "./helpers";

// Who's asking comes from a cookie, and there's no request here.
vi.mock("server-only", () => ({}));
vi.mock("@/server/auth/viewer", async (original) => ({ ...(await original<object>()), getViewerInfo: vi.fn(async () => null) }));

const author = { id: "1", username: "maya", displayName: "Maya", avatarUrl: "/media/a.webp", role: "user" as const };
const photo = { id: "m", url: "/media/p.webp", thumbUrl: "", width: 800, height: 600, alt: "A heron", color: "", video: null };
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

  it("says when a post was edited", () => {
    expect(postCard(post({})).openGraph).not.toHaveProperty("modifiedTime");
    expect(postCard(post({ editedAt: new Date(60_000) })).openGraph).toMatchObject({ publishedTime: "1970-01-01T00:00:00.000Z", modifiedTime: "1970-01-01T00:01:00.000Z" });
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
    expect(postCard(post({ body: "", media: [{ ...photo, alt: "", video: { url: "/media/v.mp4", ms: 9000, sound: true, captions: [] } }] })).description).toBe("A video");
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
    expect(profileCard(profile)).toMatchObject({ alternates: { canonical: "/@maya" }, openGraph: { url: "/@maya", type: "profile", username: "maya" } });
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

describe("the site's address", () => {
  beforeEach(() => vi.resetModules());
  afterEach(() => void vi.unstubAllEnvs());

  // Cards only hold paths. Next.js puts this in front of them.
  it.each([
    ["https://noelons.example", "https://noelons.example/"],
    [undefined, "http://localhost:3000/"],
  ])("PUBLIC_URL=%s", async (value, expected) => {
    vi.stubEnv("PUBLIC_URL", value);
    const { metadata } = await import("@/app/layout");
    expect(String(metadata.metadataBase)).toBe(expected);
  });
});

describe.skipIf(!dbAvailable())("what the pages hand out", () => {
  const profileOf = (username: string) => profileMetadata({ params: Promise.resolve({ username }) });
  const postOf = (id: string) => postMetadata({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) });
  beforeEach(truncateAll);
  afterEach(() => void vi.mocked(getViewerInfo).mockReset().mockResolvedValue(null));

  it("nothing from a suspended account, even when a moderator is looking", async () => {
    const [mod, bad] = [await makeUser("mod"), await makeUser("bad")];
    await db.update(users).set({ role: "moderator" }).where(eq(users.id, mod.id));
    await db.update(users).set({ displayName: "SLUR name", bio: "SLUR bio", avatarKey: "slur-a" }).where(eq(users.id, bad.id));
    const id = await createPost(bad.id, { body: "SLUR post" });
    expect(JSON.stringify([await profileOf(bad.username), await postOf(id)])).toMatch(/SLUR bio.*SLUR post/);

    await suspendUser(mod.id, bad.id, "hate", "");
    for (const viewer of [null, { ...author, id: mod.id, role: "moderator" }]) {
      vi.mocked(getViewerInfo).mockResolvedValue(viewer as Awaited<ReturnType<typeof getViewerInfo>>);
      expect(JSON.stringify([await profileOf(bad.username), await postOf(id)])).not.toMatch(/slur/i);
    }
    expect(await profileOf(bad.username)).toMatchObject({
      title: `@${bad.username}`,
      description: "This account is suspended.",
      robots: { index: false },
      openGraph: { title: `@${bad.username}`, images: [SITE_IMAGE] },
    });
  });

  it("one address per profile, however it was typed", async () => {
    const maya = await makeUser("maya");
    expect((await profileOf(maya.username.toUpperCase())).alternates?.canonical).toBe(`/@${maya.username}`);
  });

  it("the original post for a link to a repost, which goes there too", async () => {
    const [mod, maya, lena] = [await makeUser("mod"), await makeUser("maya"), await makeUser("lena")];
    const id = await createPost(maya.id, { body: "First light" });
    await setRepost(lena.id, id, true);
    const [repost] = await db.select({ id: posts.id }).from(posts).where(eq(posts.repostOfId, id));
    expect(await postOf(repost.id)).toEqual(await postOf(id));
    expect(await postOf(repost.id)).toMatchObject({ description: "First light", alternates: { canonical: `/p/${id}` } });

    await db.update(users).set({ role: "moderator" }).where(eq(users.id, mod.id));
    await suspendUser(mod.id, maya.id, "hate", "");
    expect(await postOf(repost.id)).toEqual({ title: "Post", robots: { index: false } });
  });

  it("nothing for an address that isn't a post", async () => {
    expect(await postOf("nope")).toEqual({ title: "Post", robots: { index: false } });
  });
});
