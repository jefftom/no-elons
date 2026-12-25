import { randomUUID } from "node:crypto";
import { storage, type BlobStorage } from "./index";
import { S3Error, S3Storage } from "./s3";

/**
 * Tries a bucket out: saves a small file, reads it back, deletes it. Throws if
 * any of that fails. "open" means strangers could read the file too, and then
 * they can read what was removed, and what's in Today.
 */
export async function tryBucket(bucket: S3Storage): Promise<"private" | "open"> {
  const key = `check/${randomUUID()}.webp`;
  const sent = Buffer.from(`NoElons checked this bucket. You can delete this file. ${key}`);
  await bucket.put(key, sent, "text/plain");
  try {
    if (!(await bucket.get(key))?.equals(sent)) throw new Error("what came back isn't what was saved");
    const stranger = await fetch(bucket.address(key), { cache: "no-store", signal: AbortSignal.timeout(10_000) });
    return stranger.ok && Buffer.from(await stranger.arrayBuffer()).equals(sent) ? "open" : "private";
  } finally {
    await bucket.delete(key);
  }
}

const REASONS: Record<string, string> = {
  NoSuchBucket: "There's no bucket called that. Check S3_BUCKET, and that S3_ENDPOINT is for the same account and region.",
  InvalidAccessKeyId: "S3_ACCESS_KEY_ID isn't a key it knows.",
  SignatureDoesNotMatch: "S3_SECRET_ACCESS_KEY doesn't go with S3_ACCESS_KEY_ID.",
  AccessDenied: "The key isn't allowed to read, write and delete files in this bucket.",
  RequestTimeTooSkewed: "This server's clock is wrong.",
  AuthorizationHeaderMalformed: "S3_REGION isn't the bucket's region.",
};

/** What to tell whoever runs the site. Never includes a setting's value. */
export function explainStorageError(err: unknown): string {
  if (err instanceof S3Error) return REASONS[err.code] ?? (err.status === 401 || err.status === 403 ? REASONS.AccessDenied : `The storage service says: ${err.message}.`);
  const cause = ((err as Error).cause ?? err) as { code?: string; name?: string; message?: string };
  if (cause.code === "ENOTFOUND") return "There's nothing at S3_ENDPOINT. Check it for typing mistakes.";
  if (cause.code === "ECONNREFUSED" || cause.name === "TimeoutError" || cause.code === "UND_ERR_CONNECT_TIMEOUT") return "The storage service isn't answering.";
  return `It didn't work: ${cause.message ?? cause.code ?? "no reason given"}.`;
}

/** How long a slow bucket may hold up the start. */
const STARTUP_MS = 15_000;

/**
 * Why the bucket is dangerous to use, or null. One that isn't working only gets
 * a line in the log: the storage may be back in a minute, and the rest of the
 * site works without it.
 */
export async function bucketProblem(bucket: BlobStorage = storage): Promise<string | null> {
  if (!(bucket instanceof S3Storage)) return null;
  try {
    const late = new Promise<never>((_, no) => setTimeout(no, STARTUP_MS, Object.assign(new Error("too slow"), { name: "TimeoutError" })).unref());
    if ((await Promise.race([tryBucket(bucket), late])) === "private") return null;
    return "Anyone can read the files in S3_BUCKET, so photos that members or moderators took down would still be up. Turn off its public access.";
  } catch (err) {
    console.error(`[startup] photos can't be saved or shown. ${explainStorageError(err)}`);
    return null;
  }
}
