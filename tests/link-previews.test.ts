import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { GET as media } from "@/app/media/[...key]/route";
import { db } from "@/server/db";
import { linkPreviews, posts, users } from "@/server/db/schema";
import { hydratePosts } from "@/server/services/hydration";
import { attachLinkPreview, getLinkPreview, sweepLinkPreviews } from "@/server/services/links";
import { removePost, restorePost } from "@/server/services/moderation";
import { createPost, deletePost, editPost } from "@/server/services/posts";
import { storage } from "@/server/storage";
import { dbAvailable, makeUser, png, truncateAll } from "./helpers";
import { startWeb } from "./web";

// The media route can ask who's signed in.
vi.mock("server-only", () => ({}));

const DAY = 24 * 3_600_000;

describe.skipIf(!dbAvailable())("link previews", () => {
  let web: Awaited<ReturnType<typeof startWeb>>;
  beforeAll(async () => {
    web = await startWeb();
  });
  beforeEach(async () => {
    await truncateAll();
    web.clear();
    web.html("news.example/bus", `<title>The 14 bus</title><meta property="og:image" content="/bus.png">`);
    const image = await png("#224466", 1200, 630);
    web.on("news.example/bus.png", (_req, res) => res.writeHead(200, { "Content-Type": "image/png" }).end(image));
  });
  afterAll(() => web.stop());

  const LINK = "http://news.example/bus";
  const attach = (postId: string) => attachLinkPreview(postId, { network: web.network });
  const linkOn = async (postId: string) => (await hydratePosts([postId], null)).get(postId)!.link;
  const imageStatus = async (url: string) =>
    (await media(new Request("http://x"), { params: Promise.resolve({ key: url.replace("/media/", "").split("/") }) })).status;

  it("puts a card on a post, with our own copy of the picture", async () => {
    const a = await makeUser();
    const id = await createPost(a.id, { body: `look ${LINK}` });
    expect(await linkOn(id)).toBeNull();
    await attach(id);
    const link = await linkOn(id);
    expect(link).toMatchObject({ url: LINK, host: "news.example", title: "The 14 bus" });
    expect(link!.image).toMatchObject({ width: 1000, height: 524 });
    expect(link!.image!.url).toMatch(/^\/media\/l\//);
    expect(await imageStatus(link!.image!.url)).toBe(200);
  });

  it("names the site it really leads to, whatever the page claims", async () => {
    web.redirect("short.example/x", "http://www.scam.example/login");
    web.html("www.scam.example/login", `<title>Your Bank</title><meta property="og:url" content="https://bank.example"><meta property="og:site_name" content="bank.example">`);
    expect(await getLinkPreview("http://short.example/x", { network: web.network })).toMatchObject({
      url: "http://www.scam.example/login",
      host: "scam.example",
    });
  });

  it("looks once for the composer and the post together, and remembers failures", async () => {
    const a = await makeUser();
    const id = await createPost(a.id, { body: LINK });
    await Promise.all([getLinkPreview(LINK, { network: web.network }), attach(id), getLinkPreview(LINK, { network: web.network })]);
    await getLinkPreview(LINK, { network: web.network });
    expect(web.hits.filter((h) => h === "news.example/bus")).toHaveLength(1);
    expect(await linkOn(id)).not.toBeNull();

    expect(await getLinkPreview("http://gone.example/", { network: web.network })).toBeNull();
    expect(await getLinkPreview("http://gone.example/", { network: web.network })).toBeNull();
    expect(web.hits.filter((h) => h === "gone.example/")).toHaveLength(1);
  });

  it("never changes a card after posting, even when the page does", async () => {
    const a = await makeUser();
    const before = await createPost(a.id, { body: LINK });
    await attach(before);
    web.html("news.example/bus", "<title>Totally different</title>");
    await db.update(linkPreviews).set({ createdAt: new Date(Date.now() - DAY - 1000) });
    const after = await createPost(a.id, { body: LINK });
    await attach(after);
    expect((await linkOn(before))!.title).toBe("The 14 bus");
    expect((await linkOn(after))!.title).toBe("Totally different");
  });

  it("leaves photos, quotes, plain posts and our own links alone", async () => {
    const a = await makeUser();
    const plain = await createPost(a.id, { body: "no link" });
    const photo = await createPost(a.id, { body: LINK, media: [{ data: await png(), alt: "" }] });
    const quote = await createPost(a.id, { body: LINK, quoteOfId: plain });
    vi.stubEnv("PUBLIC_URL", "http://news.example");
    const own = await createPost(a.id, { body: LINK });
    await attach(own);
    vi.unstubAllEnvs();
    for (const id of [plain, photo, quote]) await attach(id);
    for (const id of [plain, photo, quote, own]) expect(await linkOn(id)).toBeNull();
    expect(web.hits).toEqual([]);
  });

  it("follows edits: same link keeps its card, a new link loses it", async () => {
    const a = await makeUser();
    web.html("other.example/", "<title>Other</title>");
    const id = await createPost(a.id, { body: `teh ${LINK}` });
    await attach(id);
    expect(await editPost(a.id, id, { body: `the ${LINK}` })).toEqual({ linkChanged: false });
    expect((await linkOn(id))!.title).toBe("The 14 bus");
    expect(await editPost(a.id, id, { body: "the http://other.example/" })).toEqual({ linkChanged: true });
    expect(await linkOn(id)).toBeNull();
    await attach(id);
    expect((await linkOn(id))!.title).toBe("Other");
  });

  it("doesn't attach a card for a link that was edited away while it was loading", async () => {
    const a = await makeUser();
    const id = await createPost(a.id, { body: "http://slow.example/" });
    let answer = () => {};
    const asked = new Promise<void>((arrived) => {
      web.on("slow.example/", (_req, res) => {
        answer = () => res.writeHead(200, { "Content-Type": "text/html" }).end("<title>Too late</title>");
        arrived();
      });
    });
    const job = attach(id);
    await asked;
    await editPost(a.id, id, { body: "never mind" });
    answer();
    await job;
    expect(await linkOn(id)).toBeNull();
  });

  it("takes the card's picture down with the post, unless another post still shows it", async () => {
    const [a, b, mod] = [await makeUser(), await makeUser(), await makeUser("mod")];
    await db.update(users).set({ role: "moderator" }).where(eq(users.id, mod.id));
    const first = await createPost(a.id, { body: LINK });
    const second = await createPost(b.id, { body: LINK });
    await attach(first);
    await attach(second);
    const url = (await linkOn(first))!.image!.url;
    await removePost(mod.id, first, "spam", "");
    expect(await linkOn(first)).toBeNull();
    expect(await imageStatus(url)).toBe(200);
    await removePost(mod.id, second, "spam", "");
    expect(await imageStatus(url)).toBe(404);
    await restorePost(mod.id, second, "");
    expect(await imageStatus(url)).toBe(200);
  });

  it("sweeps up previews nobody uses, and only those", async () => {
    const a = await makeUser();
    const kept = await createPost(a.id, { body: LINK });
    await attach(kept);
    web.html("draft.example/", `<title>Never posted</title><meta property="og:image" content="http://news.example/bus.png">`);
    const draft = await getLinkPreview("http://draft.example/", { network: web.network });
    const draftKey = draft!.image!.url.replace("/media/", "");

    expect(await sweepLinkPreviews()).toBe(0); // too recent
    expect(await sweepLinkPreviews(new Date(Date.now() + 3 * DAY))).toBe(1);
    expect(await storage.get(draftKey)).toBeNull();
    expect((await linkOn(kept))!.title).toBe("The 14 bus");

    await deletePost(a.id, kept);
    const [row] = await db.select().from(posts).where(eq(posts.id, kept));
    expect(row.linkPreviewId).toBeNull();
    expect(await sweepLinkPreviews(new Date(Date.now() + 3 * DAY))).toBe(1);
  });

  it("shows a card without a picture when the picture is missing, tiny or broken", async () => {
    const tiny = await png("#000", 1, 1);
    web.on("pic.example/tiny.png", (_req, res) => res.writeHead(200, { "Content-Type": "image/png" }).end(tiny));
    web.on("pic.example/broken.png", (_req, res) => res.writeHead(200, { "Content-Type": "image/png" }).end("not a png"));
    for (const name of ["missing", "tiny", "broken"]) {
      web.html(`pic.example/${name}`, `<title>${name}</title><meta property="og:image" content="/${name}.png">`);
      expect(await getLinkPreview(`http://pic.example/${name}`, { network: web.network })).toMatchObject({ title: name, image: null });
    }
  });
});
