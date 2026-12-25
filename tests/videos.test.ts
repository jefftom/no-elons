import { mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { GET } from "@/app/media/[...key]/route";
import { LIMITS } from "@/lib/limits";
import type { Viewer } from "@/server/auth/viewer";
import { getViewer } from "@/server/auth/viewer";
import { db } from "@/server/db";
import { filesToErase, postMedia, posts, videoUploads } from "@/server/db/schema";
import { exportUserData } from "@/server/services/export";
import { saveFeedSettings } from "@/server/services/feed-settings";
import { homeFeed, photosFeed, profileFeed, profileGrid } from "@/server/services/feeds";
import { createPost, deletePost } from "@/server/services/posts";
import { follow } from "@/server/services/relationships";
import { deleteAccount } from "@/server/services/users";
import { addPiece, addVideoFile, dropVideo, startVideo, sweepVideos, videoStatus } from "@/server/services/videos";
import { storage } from "@/server/storage";
import { convert, inspect, videoProblem } from "@/server/video/convert";
import { clips, colourOf, ffmpeg, look, phoneClip, removeClips } from "./clips";
import { dbAvailable, makeUser, PASSWORD, png, truncateAll } from "./helpers";

vi.mock("server-only", () => ({}));
vi.mock("@/server/auth/viewer", async (original) => ({ ...(await original<object>()), getViewer: vi.fn(async () => null) }));

let phone: string;
const usualTemp = process.env.TMPDIR;
beforeAll(async () => {
  phone = await phoneClip();
  // Our own, so a server running on this computer doesn't get counted.
  process.env.TMPDIR = await mkdtemp(path.join(clips, "tmp-"));
});
afterAll(async () => {
  if (usualTemp === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = usualTemp;
  await removeClips();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.mocked(getViewer).mockResolvedValue(null);
});

const work = () => mkdtemp(path.join(clips, "work-"));
const make = async (file: string) => convert(file, await inspect(file), await work());

describe("converting a video", () => {
  it("has what it needs on this computer", async () => {
    expect(await videoProblem()).toBeNull();
  });

  it("turns a phone's into one that plays anywhere, upright, without where it was filmed", async () => {
    expect((await look(phone)).tags).toMatchObject({ title: "secret" });
    const made = await make(phone);
    expect(made).toMatchObject({ width: 360, height: 640, sound: true });
    const { video, audio, tags, count } = await look(made.file);
    expect(video).toMatchObject({ codec_name: "h264", pix_fmt: "yuv420p", width: 360, height: 640 });
    expect(audio).toMatchObject({ codec_name: "aac", channels: 2, sample_rate: "48000" });
    expect(count).toBe(2);
    expect(JSON.stringify(tags)).not.toMatch(/secret|52\.3|location/);
    const bytes = await readFile(made.file);
    expect(bytes.includes("52.3676")).toBe(false);
    // The index comes before the picture, so it can start before it has all arrived.
    expect(bytes.indexOf("moov")).toBeLessThan(bytes.indexOf("mdat"));
    expect(made.cover.subarray(1, 4).toString()).toBe("PNG");
  });

  it("shrinks big ones, slows fast ones, and copes with odd sizes, stretched pixels and no sound", async () => {
    const big = await ffmpeg("big.mp4", ..."-f lavfi -i testsrc2=s=2560x1440:r=60:d=0.5 -c:v libx264 -preset ultrafast".split(" "));
    const made = await make(big);
    expect(made).toMatchObject({ width: 1280, height: 720, sound: false });
    expect((await look(made.file)).video.r_frame_rate).toBe("30/1");
    const odd = await ffmpeg("odd.webm", ..."-f lavfi -i testsrc2=s=321x239:r=10:d=0.5 -c:v libvpx -deadline realtime".split(" "));
    expect(await make(odd)).toMatchObject({ width: 320, height: 238 });
    const wide = await ffmpeg("wide.mkv", ..."-f lavfi -i testsrc2=s=360x288:r=25:d=0.5 -vf setsar=2 -c:v libx264 -preset ultrafast".split(" "));
    expect(await make(wide)).toMatchObject({ width: 720, height: 288 });
  });

  it("keeps the colours of an HDR video as bright as they were", async () => {
    // Grey that HLG calls normal white: it should come out light, not murky, and still grey.
    // Labelled on the picture itself. ffmpeg 8 doesn't take these as settings for the file.
    const hlg = "format=yuv420p10le,setparams=range=tv:color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc";
    const hdr = await ffmpeg("hdr.mov", ..."-f lavfi -i color=c=0xbfbfbf:s=320x240:r=30:d=1".split(" "), "-vf", hlg, ..."-c:v libx265 -preset ultrafast -x265-params log-level=none -tag:v hvc1".split(" "));
    expect((await look(hdr)).video.color_transfer).toBe("arib-std-b67");
    const made = await make(hdr);
    expect((await look(made.file)).video).toMatchObject({ codec_name: "h264", pix_fmt: "yuv420p", color_transfer: "bt709", color_primaries: "bt709" });
    const [r, g, b] = await colourOf(made.file);
    expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThan(8);
    expect(r).toBeGreaterThan(200);
  });

  it("says so when it's too long, even if the file says it isn't", async () => {
    const long = await ffmpeg("long.mp4", ..."-f lavfi -i color=s=64x64:r=2:d=62 -c:v libx264 -preset ultrafast".split(" "));
    await expect(inspect(long)).rejects.toThrow(/up to 60 seconds/);
    await expect(convert(long, { ...(await inspect(await ffmpeg("s.mp4", ..."-f lavfi -i color=s=64x64:r=2:d=1 -c:v libx264".split(" ")))), ms: null }, await work())).rejects.toThrow(/up to 60 seconds/);
    // Exactly a minute is what a phone that stops at a minute sends.
    const minute = await ffmpeg("minute.mp4", ..."-f lavfi -i color=s=64x64:r=2:d=60 -c:v libx264 -preset ultrafast".split(" "));
    expect((await make(minute)).ms).toBeLessThanOrEqual(LIMITS.videoSeconds * 1000 + 600);
  });

  it("never opens another file or an address because a video told it to", async () => {
    await writeFile(path.join(clips, "private.ts"), await readFile(await ffmpeg("private-source.ts", ..."-f lavfi -i testsrc2=s=64x64:r=5:d=1 -c:v libx264".split(" "))));
    const tricks: Record<string, string> = {
      "playlist.mp4": `#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1.0,\nfile://${clips}/private.ts\n#EXT-X-ENDLIST\n`,
      "concat.mov": `ffconcat version 1.0\nfile '${clips}/private.ts'\n`,
      "drawing.webm": '<svg xmlns="http://www.w3.org/2000/svg"><image href="http://127.0.0.1:1/x"/></svg>',
      "words.mp4": "hello",
      "empty.mp4": "",
    };
    for (const [name, text] of Object.entries(tricks)) {
      await writeFile(path.join(clips, name), text);
      await expect(inspect(path.join(clips, name)), name).rejects.toThrow("isn't a video we can read");
    }
    await writeFile(path.join(clips, "photo.mp4"), await png());
    await expect(inspect(path.join(clips, "photo.mp4"))).rejects.toThrow("isn't a video we can read");
    // Sound on its own, with a picture for a cover.
    const song = await ffmpeg("song.m4a", ..."-f lavfi -i sine=d=1 -c:a aac".split(" "));
    await expect(inspect(song)).rejects.toThrow("isn't a video we can read");
  });
});

const viewAs = (user: { id: string } | null) => vi.mocked(getViewer).mockResolvedValue(user as unknown as Viewer);
const fetchFile = (url: string, headers: Record<string, string> = {}) => GET(new Request(`http://x${url}`, { headers }), { params: Promise.resolve({ key: url.replace("/media/", "").split("/") }) });
const leftovers = async () => (await readdir(tmpdir())).filter((f) => f.startsWith("noelons-video-"));

describe.skipIf(!dbAvailable())("posting a video", () => {
  beforeEach(truncateAll);

  async function send(ownerId: string, file: string, pieceSize = 50_000) {
    const bytes = await readFile(file);
    const id = await startVideo(ownerId, bytes.length);
    for (let at = 0; at < bytes.length; ) ({ received: at } = await addPiece(ownerId, id, at, bytes.subarray(at, at + pieceSize)));
    return id;
  }
  async function settled(ownerId: string, id: string) {
    for (;;) {
      const status = await videoStatus(ownerId, id);
      if (status.state !== "converting") return status;
      await new Promise((done) => setTimeout(done, 50));
    }
  }
  const keysOf = async (id: string) => {
    const [u] = await db.select().from(videoUploads).where(eq(videoUploads.id, id));
    return [u.videoKey!, u.coverKey!, u.thumbKey!];
  };
  const stored = async (keys: string[]) => (await Promise.all(keys.map((k) => storage.get(k)))).map((b) => !!b);
  const post = async (authorId: string, body = "") => {
    const uploadId = await addVideoFile(authorId, phone);
    const keys = await keysOf(uploadId);
    return { keys, id: await createPost(authorId, { body, video: { uploadId, alt: "A test card", captions: [{ from: 0, to: 900, text: "beep, said the machine" }] } }) };
  };

  it("arrives in pieces, gets converted, and becomes a post that plays", async () => {
    const [maya, bo] = [await makeUser("maya"), await makeUser("bo")];
    const id = await send(maya.id, phone);
    const status = await settled(maya.id, id);
    expect(status).toMatchObject({ state: "ready", progress: 100, problem: null, video: { width: 360, height: 640, sound: true } });
    expect(await leftovers()).toEqual([]);

    // Until it's posted, only its author can see it.
    const { url, coverUrl } = status.video!;
    for (const who of [null, bo]) {
      viewAs(who);
      expect([(await fetchFile(url)).status, (await fetchFile(coverUrl)).status]).toEqual([404, 404]);
    }
    viewAs(maya);
    const mine = await fetchFile(url);
    expect([mine.status, mine.headers.get("cache-control"), mine.headers.get("content-type")]).toEqual([200, "private, no-store", "video/mp4"]);
    await mine.body?.cancel();
    expect((await fetchFile(coverUrl)).headers.get("cache-control")).toBe("private, no-store");

    await expect(createPost(bo.id, { body: "mine now", video: { uploadId: id, alt: "" } })).rejects.toThrow("isn't ready");
    const postId = await createPost(maya.id, { body: "look", video: { uploadId: id, alt: " A test card ", captions: [{ from: 500, to: 99_000, text: "beep" }] } });
    const [view] = (await profileFeed(maya.id, null, "posts", null)).items;
    expect(view.post.id).toBe(postId);
    expect(view.post.media).toMatchObject([{ url: coverUrl, alt: "A test card", width: 360, height: 640, video: { url, sound: true, captions: [{ from: 500, to: status.video!.ms, text: "beep" }] } }]);
    expect(await db.select().from(videoUploads)).toEqual([]);
    await expect(createPost(maya.id, { body: "again", video: { uploadId: id, alt: "" } })).rejects.toThrow("in a post already");

    viewAs(null);
    const whole = await fetchFile(url);
    expect([whole.status, whole.headers.get("cache-control"), whole.headers.get("accept-ranges")]).toEqual([200, "public, max-age=86400", "bytes"]);
    const bytes = Buffer.from(await whole.arrayBuffer());
    expect(whole.headers.get("content-length")).toBe(String(bytes.length));
    const part = await fetchFile(url, { range: "bytes=100-199" });
    expect([part.status, part.headers.get("content-range"), part.headers.get("content-length")]).toEqual([206, `bytes 100-199/${bytes.length}`, "100"]);
    expect(Buffer.from(await part.arrayBuffer()).equals(bytes.subarray(100, 200))).toBe(true);
    expect((await fetchFile(url, { range: `bytes=${bytes.length}-` })).status).toBe(416);
  });

  it("carries on after the connection drops, and can't be mixed up by pieces that come twice", async () => {
    const [maya, bo] = [await makeUser("maya"), await makeUser("bo")];
    const bytes = await readFile(phone);
    const id = await startVideo(maya.id, bytes.length);
    expect(await addPiece(maya.id, id, 0, bytes.subarray(0, 1000))).toEqual({ received: 1000 });
    // Our answer got lost, so it comes again. Then one from too far ahead.
    expect(await addPiece(maya.id, id, 0, bytes.subarray(0, 1000))).toEqual({ received: 1000 });
    expect(await addPiece(maya.id, id, 5000, bytes.subarray(5000, 6000))).toEqual({ received: 1000 });
    expect(await addPiece(maya.id, id, NaN, bytes.subarray(0, 10))).toEqual({ received: 1000 });
    await expect(addPiece(bo.id, id, 1000, bytes.subarray(1000, 2000))).rejects.toThrow("Send it again");
    await expect(addPiece(maya.id, id, 1000, Buffer.concat([bytes, bytes]))).rejects.toThrow("more than the size");
    // Both at once, as when a phone gives up on one that did arrive.
    await Promise.all([addPiece(maya.id, id, 1000, bytes.subarray(1000)), addPiece(maya.id, id, 1000, bytes.subarray(1000))]);
    expect(await settled(maya.id, id)).toMatchObject({ state: "ready" });
  });

  it("says no before anything is sent, and tells people what's wrong with a file", async () => {
    const maya = await makeUser("maya");
    await expect(startVideo(maya.id, LIMITS.videoBytes + 1)).rejects.toThrow("up to 200 MB");
    for (const bytes of [0, -1, NaN]) await expect(startVideo(maya.id, bytes)).rejects.toThrow("empty");
    const id = await startVideo(maya.id, 5);
    await expect(addPiece(maya.id, id, 0, Buffer.from("hello"))).rejects.toThrow("isn't a video we can read");
    expect(await videoStatus(maya.id, id)).toMatchObject({ state: "failed", problem: expect.stringContaining("isn't a video") });
    await expect(createPost(maya.id, { body: "", video: { uploadId: id, alt: "" } })).rejects.toThrow("isn't ready");
    await startVideo(maya.id, 5);
    const second = await startVideo(maya.id, 5);
    await expect(startVideo(maya.id, 5)).rejects.toThrow("Wait for your other videos");
    await dropVideo(maya.id, second);
    await dropVideo(maya.id, await startVideo(maya.id, 5));
    await Promise.all((await db.select().from(videoUploads)).map((u) => dropVideo(maya.id, u.id)));
    expect(await leftovers()).toEqual([]);
  });

  it("leaves nothing behind when it's taken off the post", async () => {
    const [maya, bo] = [await makeUser("maya"), await makeUser("bo")];
    const ready = await addVideoFile(maya.id, phone);
    const keys = await keysOf(ready);
    await dropVideo(bo.id, ready);
    expect(await stored(keys)).toEqual([true, true, true]);
    await dropVideo(maya.id, ready);
    expect(await stored(keys)).toEqual([false, false, false]);

    // While it's being converted.
    const put = vi.spyOn(storage, "put");
    const busy = await send(maya.id, phone);
    await dropVideo(maya.id, busy);
    await vi.waitFor(async () => expect(await leftovers()).toEqual([]));
    await expect(videoStatus(maya.id, busy)).rejects.toThrow("isn't here any more");
    for (const [key] of put.mock.calls) expect(await storage.get(key)).toBeNull();
    // The next one still gets its turn.
    expect(await settled(maya.id, await send(maya.id, phone))).toMatchObject({ state: "ready" });
  });

  it("is erased after a day if nobody posts it, and given up on if its server stopped", async () => {
    const maya = await makeUser("maya");
    const [old, fresh] = [await addVideoFile(maya.id, phone), await addVideoFile(maya.id, phone)];
    const [oldKeys, freshKeys] = [await keysOf(old), await keysOf(fresh)];
    await db.update(videoUploads).set({ createdAt: new Date(Date.now() - 25 * 3_600_000) }).where(eq(videoUploads.id, old));
    const [stopped] = await db.insert(videoUploads).values({ ownerId: maya.id, aliveAt: new Date(Date.now() - 61_000) }).returning();
    expect(await videoStatus(maya.id, stopped.id)).toMatchObject({ state: "failed", problem: "Something interrupted this video. Send it again." });
    // A folder from before it stopped goes too, but not one that's in use.
    const [left, used] = [await mkdtemp(path.join(tmpdir(), "noelons-video-")), await mkdtemp(path.join(tmpdir(), "noelons-video-"))];
    await utimes(left, 0, 0);
    expect(await sweepVideos()).toBe(1);
    expect(await leftovers()).toEqual([path.basename(used)]);
    await rm(used, { recursive: true });
    expect(await stored([...oldKeys, ...freshKeys])).toEqual([false, false, false, true, true, true]);
    expect(await db.select().from(filesToErase)).toEqual([]);
  });

  it("goes with the post, and with the account, posted or not", async () => {
    const maya = await makeUser("maya");
    const first = await post(maya.id, "one");
    await deletePost(maya.id, first.id);
    expect(await stored(first.keys)).toEqual([false, false, false]);
    expect((await db.select().from(posts).where(eq(posts.id, first.id)))[0]).toMatchObject({ hasVideo: false, mediaCount: 0 });
    const second = await post(maya.id, "two");
    const unposted = await keysOf(await addVideoFile(maya.id, phone));
    await deleteAccount(maya.id, maya.username, PASSWORD);
    expect(await stored([...second.keys, ...unposted])).toEqual(Array(6).fill(false));
  });

  it("stays the author's to post when posting fails", async () => {
    const maya = await makeUser("maya");
    const uploadId = await addVideoFile(maya.id, phone);
    await expect(createPost(maya.id, { body: "", video: { uploadId, alt: "" }, media: [{ data: await png(), alt: "" }] })).rejects.toThrow("not both");
    await expect(createPost(maya.id, { body: "x".repeat(5000), video: { uploadId, alt: "" } })).rejects.toThrow();
    await expect(createPost(maya.id, { body: "", video: { uploadId, alt: "y".repeat(LIMITS.altTextChars + 1) } })).rejects.toThrow();
    expect(await videoStatus(maya.id, uploadId)).toMatchObject({ state: "ready" });
    await createPost(maya.id, { body: "", video: { uploadId, alt: "" } });
    expect(await db.select().from(postMedia)).toHaveLength(1);
  });

  it("is its own kind of post: not a photo, and up to each member whether it's in their Home", async () => {
    const [maya, bo] = [await makeUser("maya"), await makeUser("bo")];
    await follow(bo.id, maya.id);
    const { id } = await post(maya.id, "moving");
    const photo = await createPost(maya.id, { body: "still", media: [{ data: await png(), alt: "" }] });
    expect((await photosFeed(null, "everyone", null)).posts.map((p) => p.id)).toEqual([photo]);
    expect(JSON.stringify(await profileGrid(maya.id, null, null))).not.toContain(id);

    const plain = { today: true, reposts: true, replies: true, text: true, photos: true, videos: true, links: true, hiddenWords: "" };
    const home = async (change: Partial<typeof plain>) => {
      await saveFeedSettings(bo.id, { ...plain, ...change });
      return (await homeFeed(bo.id, null)).items.map((i) => i.post.id);
    };
    expect(await home({})).toEqual([photo, id]);
    expect(await home({ videos: false })).toEqual([photo]);
    expect(await home({ photos: false })).toEqual([id]);
    // Hidden words count in what's said, too.
    expect(await home({ hiddenWords: "machine" })).toEqual([photo]);
  });

  it("is in the copy of their data that people can download", async () => {
    const maya = await makeUser("maya");
    const { keys } = await post(maya.id, "for the archive");
    const text = JSON.stringify(await exportUserData(maya.id, "http://x"));
    expect(text).toContain(keys[0]);
    expect(text).toContain("beep, said the machine");
  });
});

it("runs with none of our settings", async () => {
  // A fake ffprobe that writes down what it was given.
  const dir = path.join(clips, "bin");
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "ffprobe"), `#!/bin/sh\nenv > "${dir}/seen"\necho '{}'\n`, { mode: 0o755 });
  vi.stubEnv("FFPROBE_PATH", path.join(dir, "ffprobe"));
  vi.resetModules();
  const fresh = await import("@/server/video/convert");
  await fresh.inspect(phone).catch(() => {});
  vi.unstubAllEnvs();
  const seen = await readFile(path.join(dir, "seen"), "utf8");
  expect(seen).toContain("PATH=");
  expect(seen).not.toMatch(/DATABASE_URL|postgres|MEDIA_DIR/);
});
