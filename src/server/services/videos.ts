/**
 * Videos on their way into a post. They're sent and converted while their
 * author is still writing, so by the time they press Post it's ready, and the
 * post is as new as it says it is.
 *
 * The server that receives a video converts it, one at a time. There's no
 * queue to survive a restart, because its author is right there: if the server
 * stops, they're told to send it again (ADR 0010).
 */
import { appendFile, mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { and, desc, eq, inArray, lt, ne, or } from "drizzle-orm";
import { isUuid, uuidv7 } from "@/lib/ids";
import { LIMITS } from "@/lib/limits";
import { db } from "../db";
import { videoUploads } from "../db/schema";
import { discard, eraseLater, eraseNow } from "../erasure";
import { AppError } from "../errors";
import { storePostPhoto, storeVideo } from "../media";
import { convert, inspect, videoProblem } from "../video/convert";
import { requireAuthor } from "./posts";
import { uploadFiles, type VideoUpload } from "./video-rows";

/** How a video is getting on, for the person who's posting it. */
export type VideoUploadView = {
  id: string;
  state: "converting" | "ready" | "failed";
  /** 0 to 100. */
  progress: number;
  /** How many others are being converted first. */
  ahead: number;
  problem: string | null;
  video: { url: string; coverUrl: string; width: number; height: number; color: string; ms: number; sound: boolean } | null;
};

const BEAT_MS = 10_000;
/** Without a word from its server for this long, it isn't coming. */
const LOST_MS = 60_000;
/** How long we wait for the next piece. Phones lose their signal in lifts and tunnels. */
const PIECE_MS = 2 * 60_000;
/** Videos one server has on its hands. With more, the wait is longer than people have. */
const MAX_AT_ONCE = 8;
const MAX_EACH = 2;
/** Per person. The oldest go when there are more. */
const KEPT_UNPOSTED = 5;
const UNPOSTED_MS = 24 * 3_600_000;

const FOLDER = "noelons-video-";
const TOO_BIG = `Videos can be up to ${LIMITS.videoBytes / 1024 / 1024} MB.`;
const INTERRUPTED = "Something interrupted this video. Send it again.";

type Job = {
  ownerId: string;
  folder: string;
  /** How big its sender says it is, and how much of it we have. */
  bytes: number;
  received: number;
  /** Pieces are written one after another, whatever order they come in. */
  writing: Promise<void>;
  /** Aborted when its author doesn't want it any more. */
  stop: AbortController;
  beat: NodeJS.Timeout;
  waiting: NodeJS.Timeout | undefined;
};

/** What this server is working on. Kept across Next's separate bundles, which each load this file. */
type Work = { jobs: Map<string, Job>; line: string[]; last: Promise<unknown> };
const globalForVideos = globalThis as unknown as { __noelonsVideos?: Work };
const here: Work = (globalForVideos.__noelonsVideos ??= { jobs: new Map(), line: [], last: Promise.resolve() });

const lost = (u: VideoUpload) => u.state === "converting" && Date.now() - u.aliveAt.getTime() > LOST_MS;
const save = (id: string, change: Partial<typeof videoUploads.$inferInsert>) => db.update(videoUploads).set(change).where(eq(videoUploads.id, id));

/** First step: may they, and is there room? Better to say no before they've sent 200 MB. */
export async function startVideo(ownerId: string, bytes: number): Promise<string> {
  await requireAuthor(ownerId);
  if (!(bytes > 0)) throw new AppError("That file is empty.");
  if (bytes > LIMITS.videoBytes) throw new AppError(TOO_BIG);
  if (await videoProblem()) throw new AppError("This server isn't set up for videos yet.", "unavailable");
  const mine = await db.select().from(videoUploads).where(eq(videoUploads.ownerId, ownerId)).orderBy(desc(videoUploads.id));
  const [busy, idle] = [mine.filter((u) => u.state === "converting" && !lost(u)), mine.filter((u) => u.state !== "converting" || lost(u))];
  if (busy.length >= MAX_EACH) throw new AppError("Wait for your other videos to finish first.", "rate_limited");
  await drop(idle.slice(KEPT_UNPOSTED - 1));

  const folder = await mkdtemp(path.join(tmpdir(), FOLDER));
  try {
    // Nothing between this and taking the place, so two people can't get the last one.
    if (here.jobs.size >= MAX_AT_ONCE) throw new AppError("A lot of videos are being made ready right now. Try again in a few minutes.", "unavailable");
    const id = await claimPlace(ownerId, folder, bytes);
    expectPiece(id);
    return id;
  } catch (err) {
    await rm(folder, { recursive: true, force: true });
    throw err;
  }
}

async function claimPlace(ownerId: string, folder: string, bytes: number): Promise<string> {
  const id = uuidv7();
  const beat = setInterval(() => void save(id, { aliveAt: new Date() }).catch(() => {}), BEAT_MS);
  here.jobs.set(id, { ownerId, folder, bytes, received: 0, writing: Promise.resolve(), stop: new AbortController(), beat, waiting: undefined });
  try {
    await db.insert(videoUploads).values({ id, ownerId });
  } catch (err) {
    clearInterval(beat);
    here.jobs.delete(id);
    throw err;
  }
  return id;
}

function expectPiece(id: string): void {
  const job = here.jobs.get(id);
  if (!job) return;
  clearTimeout(job.waiting);
  job.waiting = setTimeout(() => void end(id, new AppError(INTERRUPTED)), PIECE_MS);
}

/**
 * Second step: the file, in pieces small enough that a bad connection only
 * costs one of them. Answers with how much we have, which is where the next
 * piece starts. The last one also says whether it's a video at all.
 */
export async function addPiece(ownerId: string, id: string, from: number, piece: Buffer): Promise<{ received: number }> {
  const job = here.jobs.get(id);
  if (!job || job.ownerId !== ownerId) throw new AppError(INTERRUPTED, "not_found");
  // One we have already, because our answer to it got lost. Saying where we are puts that right.
  if (from !== job.received || !piece.length) return { received: job.received };
  if (job.received + piece.length > job.bytes) throw new AppError("That's more than the size you gave. Send it again.");

  job.received += piece.length;
  const complete = job.received === job.bytes;
  const source = path.join(job.folder, "sent");
  job.writing = job.writing.then(() => appendFile(source, piece));
  expectPiece(id);
  try {
    await job.writing;
    if (complete) {
      clearTimeout(job.waiting);
      const about = await inspect(source);
      // Everyone takes turns: one conversion already uses every core.
      here.line.push(id);
      here.last = here.last.then(() => make(id, source, about, job.folder, job.stop.signal)).then(
        () => end(id),
        (err) => end(id, err),
      );
    }
  } catch (err) {
    await end(id, err);
    throw err;
  }
  return { received: job.received };
}

/** The server is done with it, one way or the other. */
async function end(id: string, err?: unknown): Promise<void> {
  const job = here.jobs.get(id);
  if (!job) return;
  here.jobs.delete(id);
  here.line = here.line.filter((x) => x !== id);
  clearInterval(job.beat);
  clearTimeout(job.waiting);
  // If it was aborted, its author took it away, and there's nobody to tell.
  if (err && !job.stop.signal.aborted) {
    const known = err instanceof AppError;
    if (!known) console.error("[video] couldn't convert one:", err);
    await save(id, { state: "failed", problem: known ? err.message : "We couldn't convert that video. Try a different file." }).catch((e) => console.error("[video] couldn't say one failed:", (e as Error).message));
  }
  await job.writing.catch(() => {});
  await rm(job.folder, { recursive: true, force: true }).catch((e) => console.error("[video] couldn't clean up:", (e as Error).message));
}

/** Converts it and puts it in storage. */
async function make(id: string, source: string, about: Awaited<ReturnType<typeof inspect>>, folder: string, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  let shown = 0;
  const made = await convert(
    source,
    about,
    folder,
    (progress) => {
      if (progress < shown + 3) return;
      shown = progress;
      void save(id, { progress }).catch(() => {});
    },
    signal,
  );
  const cover = await storePostPhoto(made.cover);
  let videoKey: string | null = null;
  try {
    videoKey = await storeVideo(await readFile(made.file));
    const [kept] = await save(id, {
      state: "ready",
      progress: 100,
      videoKey,
      coverKey: cover.storageKey,
      thumbKey: cover.thumbKey,
      width: made.width,
      height: made.height,
      color: cover.color,
      videoMs: made.ms,
      hasSound: made.sound,
    }).returning({ id: videoUploads.id });
    // Its author took it off the post, or left, while we were busy.
    if (!kept) await discard([videoKey, cover.storageKey, cover.thumbKey]);
  } catch (err) {
    await discard([videoKey, cover.storageKey, cover.thumbKey]);
    throw err;
  }
}

/** For the seed script and tests, which have the file already and can wait. */
export async function addVideoFile(ownerId: string, file: string): Promise<string> {
  const [row] = await db.insert(videoUploads).values({ ownerId }).returning({ id: videoUploads.id });
  const folder = await mkdtemp(path.join(tmpdir(), FOLDER));
  try {
    await make(row.id, file, await inspect(file), folder, new AbortController().signal);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
  return row.id;
}

export async function videoStatus(ownerId: string, id: string): Promise<VideoUploadView> {
  const [u] = isUuid(id) ? await db.select().from(videoUploads).where(and(eq(videoUploads.id, id), eq(videoUploads.ownerId, ownerId))) : [];
  if (!u) throw new AppError("That video isn't here any more. Send it again.", "not_found");
  const gone = lost(u);
  return {
    id,
    state: gone ? "failed" : u.state,
    progress: u.progress,
    ahead: Math.max(0, here.line.indexOf(id)),
    problem: gone ? INTERRUPTED : u.problem,
    // Never a CDN's address: nobody but its author can have it yet, and only we know who's asking.
    video:
      u.state === "ready"
        ? { url: `/media/${u.videoKey}`, coverUrl: `/media/${u.coverKey}`, width: u.width, height: u.height, color: u.color, ms: u.videoMs, sound: u.hasSound }
        : null,
  };
}

async function drop(uploads: VideoUpload[]): Promise<void> {
  if (!uploads.length) return;
  const keys: Array<string | null> = [];
  await db.transaction(async (tx) => {
    // What the rows say now, not what they said a moment ago: one may have just become ready, or been posted.
    const gone = await tx.delete(videoUploads).where(inArray(videoUploads.id, uploads.map((u) => u.id))).returning();
    keys.push(...gone.flatMap(uploadFiles));
    await eraseLater(tx, keys);
  });
  for (const u of uploads) {
    here.jobs.get(u.id)?.stop.abort();
    // One being converted ends by itself, now that it's stopped. One still arriving has nothing to stop.
    if (!here.line.includes(u.id)) await end(u.id);
  }
  await eraseNow(keys);
}

/** Its author took it off the post. */
export async function dropVideo(ownerId: string, id: string): Promise<void> {
  if (!isUuid(id)) return;
  await drop(await db.select().from(videoUploads).where(and(eq(videoUploads.id, id), eq(videoUploads.ownerId, ownerId))));
}

/** What a server that stopped halfway left on its disk. */
async function sweepFolders(): Promise<void> {
  const mine = new Set([...here.jobs.values()].map((j) => j.folder));
  for (const name of await readdir(tmpdir())) {
    const folder = path.join(tmpdir(), name);
    if (!name.startsWith(FOLDER) || mine.has(folder)) continue;
    const { mtimeMs } = await stat(folder);
    if (Date.now() - mtimeMs > 3_600_000) await rm(folder, { recursive: true, force: true });
  }
}

/** Erases the ones nobody posted. */
export async function sweepVideos(): Promise<number> {
  await sweepFolders().catch((err) => console.error("[video] couldn't clean up:", (err as Error).message));
  const old = await db
    .select()
    .from(videoUploads)
    .where(or(lt(videoUploads.createdAt, new Date(Date.now() - UNPOSTED_MS)), and(ne(videoUploads.state, "ready"), lt(videoUploads.aliveAt, new Date(Date.now() - 3_600_000)))))
    .limit(200);
  await drop(old);
  return old.length;
}
