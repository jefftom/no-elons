import { createHash } from "node:crypto";
import { AwsClient } from "aws4fetch";
import { BUCKET_SETTINGS } from "../settings";
import { parseRange, type BlobStorage, type OpenFile } from "./index";

export type S3Config = { endpoint: string; bucket: string; region: string; accessKeyId: string; secretAccessKey: string };

/** Null when no bucket is set up. A half-done setup throws, so photos can't quietly end up on the disk instead. */
export function s3Config(env: Record<string, string | undefined>): S3Config | null {
  const missing = BUCKET_SETTINGS.filter((name) => !env[name]);
  if (missing.length === BUCKET_SETTINGS.length) return null;
  if (missing.length) throw new Error(`To keep photos in a bucket, ${missing.join(" and ")} must be set too.`);
  return {
    endpoint: env.S3_ENDPOINT!.replace(/\/$/, ""),
    bucket: env.S3_BUCKET!,
    region: env.S3_REGION || "auto",
    accessKeyId: env.S3_ACCESS_KEY_ID!,
    secretAccessKey: env.S3_SECRET_ACCESS_KEY!,
  };
}

/** What the storage service said was wrong. `code` is one of S3's own, like NoSuchBucket. */
export class S3Error extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    doing: string,
  ) {
    super(`${doing}: ${code || "no reason given"} (${status})`);
    this.name = "S3Error";
  }
}

const TRIES = 3;
const TIMEOUT_MS = 20_000;
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

/**
 * Any service that speaks S3: Cloudflare R2, Amazon S3, Backblaze B2, or one you
 * run yourself. Only the four plainest operations are used, so there's nothing
 * to tie us to one of them.
 */
export class S3Storage implements BlobStorage {
  private readonly client: AwsClient;

  constructor(
    private readonly config: S3Config,
    /** The first wait before trying again. Tests make both of these shorter. */
    private readonly pauseMs = 200,
    private readonly timeoutMs = TIMEOUT_MS,
  ) {
    const { accessKeyId, secretAccessKey, region } = config;
    this.client = new AwsClient({ accessKeyId, secretAccessKey, region, service: "s3" });
  }

  /** The file's address at the storage service. No use to a browser: the bucket is private. */
  address(key: string): string {
    return `${this.config.endpoint}/${this.config.bucket}/${key}`;
  }

  /** Every operation can safely be repeated, so a bad connection or an overloaded service gets another go. */
  private async send(method: "GET" | "PUT" | "DELETE" | "HEAD", key: string, init: { headers?: Record<string, string>; body?: Buffer; stream?: boolean; signal?: AbortSignal } = {}): Promise<Response> {
    // A big file gets longer: 500 KB a second is a slow line between two servers.
    const patience = this.timeoutMs + (init.body?.length ?? 0) / 500;
    for (let attempt = 1; ; attempt++) {
      const late = new AbortController();
      const timer = setTimeout(() => late.abort(new DOMException("too slow", "TimeoutError")), patience).unref();
      try {
        const { url, headers } = await this.client.sign(this.address(key), { method, headers: init.headers });
        // Not the signed Request itself: Next's own fetch copies one as a stream, which loses the length S3 insists on.
        const res = await fetch(url, { method, headers, body: init.body as BodyInit | undefined, cache: "no-store", signal: init.signal ? AbortSignal.any([late.signal, init.signal]) : late.signal });
        // Someone watches a video at their own speed, so then only the start of the answer has to be quick.
        if (init.stream) clearTimeout(timer);
        if ((res.status < 500 && res.status !== 429) || attempt === TRIES) return res;
        await res.body?.cancel();
      } catch (err) {
        if (init.signal?.aborted) throw err;
        const cause = ((err as Error).cause ?? err) as { code?: unknown; name?: string };
        // One that took this long and said nothing won't be quicker next time, and somebody is waiting.
        if (attempt === TRIES || cause.name === "TimeoutError") throw new Error(`the storage service isn't answering (${typeof cause.code === "string" ? cause.code : cause.name})`, { cause });
      }
      await wait(this.pauseMs * 4 ** (attempt - 1));
    }
  }

  private async failed(res: Response, doing: string): Promise<S3Error> {
    const text = await res.text().catch(() => "");
    return new S3Error(res.status, text.match(/<Code>([\w.]+)<\/Code>/)?.[1] ?? "", doing);
  }

  async put(key: string, data: Buffer, contentType: string): Promise<void> {
    // The service checks what arrived against this, and refuses a file that got damaged on the way.
    const digest = createHash("sha256").update(data).digest("hex");
    const res = await this.send("PUT", key, { headers: { "Content-Type": contentType, "X-Amz-Content-Sha256": digest }, body: data });
    if (!res.ok) throw await this.failed(res, `couldn't save ${key}`);
    await res.body?.cancel();
  }

  async get(key: string): Promise<Buffer | null> {
    const res = await this.send("GET", key);
    if (res.ok) return Buffer.from(await res.arrayBuffer());
    const error = await this.failed(res, `couldn't read ${key}`);
    if (error.status === 404 && error.code !== "NoSuchBucket") return null;
    throw error;
  }

  async open(key: string, range: string | null, signal?: AbortSignal): Promise<OpenFile | "bad range" | null> {
    // Only pass on what we'd understand ourselves.
    const wanted = range && parseRange(range, Infinity) ? { Range: range } : undefined;
    const res = await this.send("GET", key, { headers: wanted, stream: true, signal });
    if (res.ok && res.body) {
      const [, start, end, size] = res.headers.get("content-range")?.match(/^bytes (\d+)-(\d+)\/(\d+)$/) ?? [];
      return { body: res.body, size: Number(size ?? res.headers.get("content-length")), part: size ? { start: Number(start), end: Number(end) } : null };
    }
    const error = await this.failed(res, `couldn't open ${key}`);
    if (error.status === 416) return "bad range";
    if (error.status === 404 && error.code !== "NoSuchBucket") return null;
    throw error;
  }

  async delete(key: string): Promise<void> {
    const res = await this.send("DELETE", key);
    if (res.ok) return void (await res.body?.cancel());
    const error = await this.failed(res, `couldn't delete ${key}`);
    if (error.status !== 404 || error.code === "NoSuchBucket") throw error;
  }

  /** How big a file is, or null if it isn't there. */
  async size(key: string): Promise<number | null> {
    const res = await this.send("HEAD", key);
    if (res.ok) return Number(res.headers.get("content-length"));
    if (res.status === 404) return null;
    throw new S3Error(res.status, "", `couldn't look for ${key}`);
  }
}
