import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { GET } from "@/app/media/[...key]/route";
import { db } from "@/server/db";
import { filesToErase, postMedia, todayPosts, users } from "@/server/db/schema";
import { sweepFiles } from "@/server/erasure";
import { createPost, deletePost } from "@/server/services/posts";
import { addToday } from "@/server/services/today";
import { deleteAccount, updateProfile } from "@/server/services/users";
import { mediaUrl, storage, type BlobStorage } from "@/server/storage";
import { bucketProblem, explainStorageError, tryBucket } from "@/server/storage/check";
import { copyToBucket } from "@/server/storage/copy";
import { LocalStorage } from "@/server/storage/local";
import { s3Config, S3Storage } from "@/server/storage/s3";
import { makeBucket, pretendBucket, realBucketConfig, SECRET } from "./bucket";
import { dbAvailable, makeUser, PASSWORD, png, truncateAll } from "./helpers";

vi.mock("server-only", () => ({}));
vi.mock("@/server/auth/viewer", async (original) => ({ ...(await original<object>()), getViewer: vi.fn(async () => null) }));

const pretend = await pretendBucket();
const real = realBucketConfig();
const folder = await mkdtemp(path.join(tmpdir(), "noelons-storage-"));
const KEY = "p/2026/12/0193-abc_t.webp";
const problemOf = (work: Promise<unknown>): Promise<Error> => work.then(() => expect.fail("it worked"), (err: Error) => err);

beforeAll(async () => {
  if (real) await makeBucket(real);
});
beforeEach(() => pretend.reset());
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
afterAll(async () => {
  await pretend.stop();
  await rm(folder, { recursive: true, force: true });
});

const kinds: Array<[string, () => BlobStorage]> = [
  ["a folder", () => new LocalStorage(folder)],
  ["a pretend bucket", () => pretend.storage],
];
if (real) kinds.push(["a real bucket", () => new S3Storage(real, 1)]);

describe.each(kinds)("keeping files in %s", (_name, open) => {
  it("gives back exactly what was saved, and then it's gone", async () => {
    const store = open();
    const photo = await png("#123456", 300, 200);
    expect(await store.get(KEY)).toBeNull();
    await store.put(KEY, photo, "image/webp");
    expect((await store.get(KEY))?.equals(photo)).toBe(true);
    await store.put(KEY, Buffer.from("other"), "image/webp");
    expect((await store.get(KEY))?.toString()).toBe("other");
    await store.delete(KEY);
    expect(await store.get(KEY)).toBeNull();
    await store.delete(KEY); // already gone is fine
  });

  it("hands over a part of a big one, without keeping any of it", async () => {
    const store = open();
    const [key, film] = ["v/2026/12/0193-abc.mp4", Buffer.from(Array.from({ length: 300_000 }, (_, i) => (i * 7) % 251))];
    expect(await store.open(key, null)).toBeNull();
    await store.put(key, film, "video/mp4");
    const read = async (range: string | null) => {
      const found = await store.open(key, range);
      if (!found || found === "bad range") return found;
      return { size: found.size, part: found.part, right: Buffer.from(await new Response(found.body).arrayBuffer()).equals(found.part ? film.subarray(found.part.start, found.part.end + 1) : film) };
    };
    const last = film.length - 1;
    expect(await read(null)).toEqual({ size: film.length, part: null, right: true });
    expect(await read("bytes=0-1")).toEqual({ size: film.length, part: { start: 0, end: 1 }, right: true });
    expect(await read("bytes=200000-")).toEqual({ size: film.length, part: { start: 200_000, end: last }, right: true });
    expect(await read("bytes=200000-900000")).toEqual({ size: film.length, part: { start: 200_000, end: last }, right: true });
    expect(await read("bytes=-500")).toEqual({ size: film.length, part: { start: last - 499, end: last }, right: true });
    expect(await read("bytes=300000-")).toBe("bad range");
    // Several parts at once, or nonsense: the whole file is a right answer too.
    for (const odd of ["bytes=0-1,5-6", "bytes=-", "lines=1-2", "bytes=a-b"]) expect(await read(odd)).toEqual({ size: film.length, part: null, right: true });
    // Someone who scrolls on doesn't leave it open.
    const leaving = new AbortController();
    const half = await store.open(key, null, leaving.signal);
    if (!half || half === "bad range") return expect.fail("not there");
    const reader = half.body.getReader();
    await reader.read();
    leaving.abort();
    await expect((async () => { while (!(await reader.read()).done); })()).rejects.toThrow();
    await store.delete(key);
  });

  it("copes with many at once, and an empty one", async () => {
    const store = open();
    const keys = Array.from({ length: 30 }, (_, i) => `p/2026/12/many-${i}.webp`);
    await Promise.all(keys.map((k, i) => store.put(k, Buffer.alloc(i * 1000, i), "image/webp")));
    const back = await Promise.all(keys.map((k) => store.get(k)));
    expect(back.map((b) => b?.length)).toEqual(keys.map((_, i) => i * 1000));
    await Promise.all(keys.map((k) => store.delete(k)));
  });
});

describe("a folder", () => {
  it("never leaves half a file, and says when it can't tell whether there is one", async () => {
    const store = new LocalStorage(folder);
    await mkdir(path.join(folder, "p/dir.webp"), { recursive: true });
    await expect(store.put("p/dir.webp", Buffer.from("x"))).rejects.toThrow();
    expect((await readdir(path.join(folder, "p"))).filter((f) => f.endsWith(".partial"))).toEqual([]);
    await expect(store.get("p/dir.webp")).rejects.toThrow(/EISDIR/);
    await expect(store.get("../secrets.webp")).rejects.toThrow("Invalid storage key");
  });
});

describe("a bucket that misbehaves", () => {
  const { storage: bucket } = pretend;

  it("gets another go when it's overloaded or hangs up", async () => {
    pretend.interfere((res, n) => (n === 1 ? void res.writeHead(503).end() : n === 2 ? void res.destroy() : false));
    await bucket.put(KEY, Buffer.from("photo"), "image/webp");
    expect(pretend.requests).toHaveLength(3);
    expect(pretend.files.get(KEY)?.toString()).toBe("photo");
  });

  it("gives up after three, and never says the photo doesn't exist when it couldn't find out", async () => {
    pretend.interfere((res) => void res.writeHead(500).end("<Error><Code>InternalError</Code></Error>"));
    for (const work of [() => bucket.get(KEY), () => bucket.put(KEY, Buffer.from("x"), "image/webp"), () => bucket.delete(KEY), () => bucket.size(KEY)]) {
      pretend.requests.length = 0;
      await expect(work()).rejects.toThrow(/\(500\)/);
      expect(pretend.requests).toHaveLength(3);
    }
    pretend.interfere((res) => void res.destroy());
    await expect(bucket.get(KEY)).rejects.toThrow();
  });

  it("is told how long the file is, whatever wraps fetch", async () => {
    // Next replaces fetch in a running server. It passes an address and a buffer on as they are, but turns a Request into a stream.
    const fetched = vi.spyOn(globalThis, "fetch");
    await bucket.put(KEY, Buffer.from("photo"), "image/webp");
    const [address, init] = fetched.mock.calls[0];
    expect(typeof address).toBe("string");
    expect(Buffer.isBuffer(init?.body)).toBe(true);
  });

  it("isn't waited for three times when it says nothing at all", async () => {
    pretend.interfere(() => {});
    const err = await problemOf(new S3Storage(pretend.config, 1, 100).get(KEY));
    expect(pretend.requests).toHaveLength(1);
    expect(err.message).toBe("the storage service isn't answering (TimeoutError)");
    expect(explainStorageError(err)).toBe("The storage service isn't answering.");
  });

  it("isn't asked again when the answer won't change", async () => {
    pretend.interfere((res) => void res.writeHead(403).end("<Error><Code>SignatureDoesNotMatch</Code></Error>"));
    const err = await problemOf(bucket.put(KEY, Buffer.from("x"), "image/webp"));
    expect(pretend.requests).toHaveLength(1);
    expect(explainStorageError(err)).toBe("S3_SECRET_ACCESS_KEY doesn't go with S3_ACCESS_KEY_ID.");
    expect(`${err.message} ${err.stack}`).not.toContain(SECRET);
  });

  it("isn't the same as an empty one when the name is wrong", async () => {
    const lost = new S3Storage({ ...pretend.config, bucket: "typo" }, 1);
    for (const work of [() => lost.get(KEY), () => lost.put(KEY, Buffer.from("x"), "image/webp"), () => lost.delete(KEY)]) {
      expect(explainStorageError(await problemOf(work()))).toMatch(/no bucket called that/);
    }
  });

  it("explains an address that leads nowhere", async () => {
    const nowhere = (endpoint: string) => problemOf(new S3Storage({ ...pretend.config, endpoint }, 1).get(KEY)).then(explainStorageError);
    expect(await nowhere("http://127.0.0.1:1")).toMatch(/isn't answering|didn't work/);
    expect(await nowhere("http://nothing.invalid")).toMatch(/nothing at S3_ENDPOINT/);
  });
});

describe("trying a bucket out", () => {
  it("is happy with a private one, and cleans up after itself", async () => {
    expect(await tryBucket(pretend.storage)).toBe("private");
    expect(pretend.files.size).toBe(0);
    expect(await bucketProblem(pretend.storage)).toBeNull();
    expect(await bucketProblem(new LocalStorage(folder))).toBeNull();
  });

  it("won't have one that strangers can read", async () => {
    pretend.letAnyoneIn(true);
    expect(await tryBucket(pretend.storage)).toBe("open");
    expect(await bucketProblem(pretend.storage)).toMatch(/Anyone can read/);
    expect(pretend.files.size).toBe(0);
  });

  it("only logs one that's down, so the rest of the site can start", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    pretend.interfere((res) => void res.writeHead(503).end());
    expect(await bucketProblem(pretend.storage)).toBeNull();
    expect(log.mock.calls.join()).toMatch(/photos can't be saved or shown/);
  });

  it.skipIf(!real)("works on a real server, which also turns away a wrong secret", async () => {
    expect(await tryBucket(new S3Storage(real!, 1))).toBe("private");
    const wrong = await problemOf(tryBucket(new S3Storage({ ...real!, secretAccessKey: "nope" }, 1)));
    expect(explainStorageError(wrong)).toBe("S3_SECRET_ACCESS_KEY doesn't go with S3_ACCESS_KEY_ID.");
    const lost = await problemOf(tryBucket(new S3Storage({ ...real!, bucket: "no-such-bucket" }, 1)));
    expect(explainStorageError(lost)).toMatch(/no bucket called that/);
  });
});

describe("choosing where photos go", () => {
  const all = { S3_ENDPOINT: "https://s3.example.com/", S3_BUCKET: "photos", S3_ACCESS_KEY_ID: "id", S3_SECRET_ACCESS_KEY: SECRET };

  it("is a bucket when all of it is set, and never quietly the disk when only some is", () => {
    expect(s3Config({})).toBeNull();
    expect(s3Config({ S3_BUCKET: "" })).toBeNull();
    expect(s3Config(all)).toEqual({ endpoint: "https://s3.example.com", bucket: "photos", region: "auto", accessKeyId: "id", secretAccessKey: SECRET });
    expect(s3Config({ ...all, S3_REGION: "eu-central-1" })?.region).toBe("eu-central-1");
    expect(() => s3Config({ ...all, S3_SECRET_ACCESS_KEY: undefined })).toThrow(/S3_SECRET_ACCESS_KEY/);
  });

  it("gives browsers our own address, or the CDN's, but never the bucket's", () => {
    expect(mediaUrl(KEY)).toBe(`/media/${KEY}`);
    vi.stubEnv("MEDIA_PUBLIC_BASE_URL", "https://cdn.example/media/");
    expect(mediaUrl(KEY)).toBe(`https://cdn.example/media/${KEY}`);
    expect(mediaUrl("t/2026/12/x.webp")).toBe("/media/t/2026/12/x.webp");
    expect(mediaUrl(null)).toBeNull();
  });
});

describe("copying a folder to a bucket", () => {
  it("sends every photo once, checks what's there, and leaves the folder alone", async () => {
    const from = await mkdtemp(path.join(folder, "copy-"));
    const files: Record<string, string> = { "a/2026/12/one.webp": "one", "p/2026/12/two.webp": "two", "p/2026/12/two_t.webp": "2", "p/2026/12/half.webp.partial": "ha", ".DS_Store": "junk" };
    for (const [name, text] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(from, name)), { recursive: true });
      await writeFile(path.join(from, name), text);
    }
    pretend.files.set("p/2026/12/two.webp", Buffer.from("tw")); // cut short last time
    const seen: number[] = [];
    const first = await copyToBucket(from, pretend.storage, (done, of) => seen.push(done / of));
    expect(first).toMatchObject({ copied: 3, already: 0, failed: [] });
    expect(first.ignored.sort()).toEqual([".DS_Store", "p/2026/12/half.webp.partial"]);
    expect(seen.at(-1)).toBe(1);
    expect(Object.fromEntries([...pretend.files].map(([k, v]) => [k, v.toString()]))).toEqual({ "a/2026/12/one.webp": "one", "p/2026/12/two.webp": "two", "p/2026/12/two_t.webp": "2" });
    expect(await copyToBucket(from, pretend.storage)).toMatchObject({ copied: 0, already: 3 });
    expect((await readdir(from, { recursive: true, withFileTypes: true })).filter((f) => f.isFile())).toHaveLength(5);

    pretend.files.clear();
    pretend.interfere((res) => void res.writeHead(403).end("<Error><Code>AccessDenied</Code></Error>"));
    expect((await copyToBucket(from, pretend.storage)).failed).toHaveLength(3);
  });
});

describe.skipIf(!dbAvailable())("a deleted photo", () => {
  beforeEach(truncateAll);

  const list = async () => (await db.select({ key: filesToErase.key }).from(filesToErase)).map((r) => r.key).sort();
  const later = () => db.update(filesToErase).set({ triedAt: new Date(Date.now() - 6 * 60_000) });
  const exist = async (keys: string[]) => (await Promise.all(keys.map((k) => storage.get(k)))).filter(Boolean).length;
  async function photoPost(authorId: string) {
    const id = await createPost(authorId, { body: "Look", media: [{ data: await png(), alt: "" }] });
    const [m] = await db.select().from(postMedia).where(eq(postMedia.postId, id));
    return { id, keys: [m.storageKey, m.thumbKey] };
  }

  it("is gone from storage at once, and off the list", async () => {
    const ana = await makeUser("ana");
    const { id, keys } = await photoPost(ana.id);
    expect(await exist(keys)).toBe(2);
    await deletePost(ana.id, id);
    expect(await exist(keys)).toBe(0);
    expect(await list()).toEqual([]);
  });

  it("is erased later if storage was down, without anyone doing anything", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const ana = await makeUser("ana");
    const { id, keys } = await photoPost(ana.id);
    const down = vi.spyOn(storage, "delete").mockRejectedValue(new Error("bucket says no"));
    await deletePost(ana.id, id); // the member isn't bothered with it
    expect(await exist(keys)).toBe(2);
    expect(await list()).toEqual([...keys].sort());
    expect(log.mock.calls.join()).toMatch(/couldn't delete 2 files/);

    expect(await sweepFiles()).toBe(0);
    expect(await list()).toHaveLength(2);
    down.mockRestore();
    expect(await sweepFiles()).toBe(0); // tried a moment ago
    await later();
    expect(await sweepFiles()).toBe(2);
    expect(await exist(keys)).toBe(0);
    expect(await list()).toEqual([]);
  });

  it("doesn't keep anyone waiting when storage hangs, and still goes", async () => {
    const ana = await makeUser("ana");
    const { id, keys } = await photoPost(ana.id);
    const really = storage.delete.bind(storage);
    let answer = () => {};
    const hung = new Promise<void>((done) => (answer = done));
    vi.spyOn(storage, "delete").mockImplementation(async (key) => hung.then(() => really(key)));
    const started = Date.now();
    await deletePost(ana.id, id);
    expect(Date.now() - started).toBeLessThan(8000);
    expect(await list()).toHaveLength(2);
    answer();
    await vi.waitFor(async () => expect(await list()).toEqual([]));
    expect(await exist(keys)).toBe(0);
  }, 12_000);

  it("that won't go doesn't hold up the others", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const keys = Array.from({ length: 450 }, (_, i) => `p/2026/12/old-${String(i).padStart(3, "0")}.webp`);
    await db.insert(filesToErase).values(keys.map((key) => ({ key })));
    vi.spyOn(storage, "delete").mockImplementation(async (key) => {
      if (key === keys[0]) throw new Error("stuck");
    });
    expect(await sweepFiles()).toBe(449);
    expect(await list()).toEqual([keys[0]]);
  });

  it("goes with the account, wherever it was used", async () => {
    const [ana, bo] = [await makeUser("ana"), await makeUser("bo")];
    const [post, kept] = [await photoPost(ana.id), await photoPost(bo.id)];
    await addToday(ana.id, { body: "", photo: await png() });
    await updateProfile(ana.id, { displayName: "Ana", bio: "", location: "", website: "" }, { avatar: await png(), banner: await png() });
    const [u] = await db.select().from(users).where(eq(users.id, ana.id));
    const [t] = await db.select().from(todayPosts).where(eq(todayPosts.authorId, ana.id));
    const keys = [...post.keys, u.avatarKey!, u.bannerKey!, t.photoKey!];
    expect(await exist(keys)).toBe(5);
    await deleteAccount(ana.id, ana.username, PASSWORD);
    expect(await exist(keys)).toBe(0);
    expect(await exist(kept.keys)).toBe(2);
    expect(await list()).toEqual([]);
  });

  it("isn't left behind when only half of it could be saved", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const ana = await makeUser("ana");
    const saved: string[] = [];
    const put = storage.put.bind(storage);
    vi.spyOn(storage, "put").mockImplementation(async (key, data, type) => {
      if (key.endsWith("_t.webp")) throw new Error("full");
      await put(key, data, type);
      saved.push(key);
    });
    await expect(createPost(ana.id, { body: "Look", media: [{ data: await png(), alt: "" }] })).rejects.toThrow(/couldn't save your picture/);
    expect(saved).toHaveLength(1);
    expect(await exist(saved)).toBe(0);
  });

  it("isn't left behind when two saves replace the same picture, or the second picture is no good", async () => {
    const ana = await makeUser("ana");
    const name = { displayName: "Ana", bio: "", location: "", website: "" };
    const saved: string[] = [];
    const put = storage.put.bind(storage);
    vi.spyOn(storage, "put").mockImplementation(async (key, data, type) => (saved.push(key), put(key, data, type)));
    await updateProfile(ana.id, name, { avatar: await png() });
    await Promise.all([updateProfile(ana.id, name, { avatar: await png("#111111") }), updateProfile(ana.id, name, { avatar: await png("#222222") })]);
    await expect(updateProfile(ana.id, name, { avatar: await png(), banner: Buffer.from("not a picture") })).rejects.toThrow(/isn't an image/);
    expect(saved).toHaveLength(4);
    const [u] = await db.select().from(users).where(eq(users.id, ana.id));
    expect(await exist(saved)).toBe(1);
    expect(await storage.get(u.avatarKey!)).not.toBeNull();
  });

  it("isn't confused with storage being down", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const ana = await makeUser("ana");
    const { keys } = await photoPost(ana.id);
    const load = async () => {
      const res = await GET(new Request("http://x"), { params: Promise.resolve({ key: keys[0].split("/") }) });
      return `${res.status} ${res.headers.get("Cache-Control")}`;
    };
    expect(await load()).toBe("200 public, max-age=86400");
    const down = vi.spyOn(storage, "get").mockRejectedValue(new Error("bucket says no"));
    expect(await load()).toBe("503 no-store"); // no browser or CDN remembers this
    down.mockRestore();
    expect(await load()).toBe("200 public, max-age=86400");
  });
});
