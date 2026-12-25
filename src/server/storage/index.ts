/**
 * Where members' files are kept. The app only talks to this interface.
 *
 * `LocalStorage` writes to a folder: fine for development, and for one server
 * whose disk is backed up. `S3Storage` keeps them in a private bucket. Either
 * way nothing outside reads the files directly: /media does, after checking
 * they may be seen.
 */
import { LocalStorage } from "./local";
import { S3Storage, s3Config } from "./s3";

export type OpenFile = {
  body: ReadableStream<Uint8Array>;
  /** How big the whole file is. */
  size: number;
  /** The first and last byte in `body`, when only a part was asked for. */
  part: { start: number; end: number } | null;
};

/** The one kind of range players ask for. Anything else is ignored, and the whole file is a right answer to that. */
export function parseRange(header: string | null, size: number): OpenFile["part"] | "bad range" {
  const [, from, to] = header?.match(/^bytes=(\d*)-(\d*)$/) ?? [];
  if (!from && !to) return null;
  const start = from ? Number(from) : Math.max(0, size - Number(to));
  const end = from && to ? Math.min(Number(to), size - 1) : size - 1;
  return start <= end ? { start, end } : "bad range";
}

export interface BlobStorage {
  /** Once this resolves, the file is safely stored. */
  put(key: string, data: Buffer, contentType: string): Promise<void>;
  /** Null if there's no such file. Throws if we couldn't find out. */
  get(key: string): Promise<Buffer | null>;
  /**
   * The same for a big file: handed over as it's read, never all in memory.
   * `range` is a browser's Range header, for the part of a video it wants next.
   */
  open(key: string, range: string | null, signal?: AbortSignal): Promise<OpenFile | "bad range" | null>;
  /** Fine if it's already gone. Throws if it might still be there. */
  delete(key: string): Promise<void>;
}

const KEY_RE = /^[a-z0-9]+(?:\/[a-z0-9_-]+)*\.(?:webp|mp4)$/;

export function isValidKey(key: string): boolean {
  return KEY_RE.test(key) && !key.includes("..");
}

const globalForStorage = globalThis as unknown as { __noelonsStorage?: BlobStorage };

function open(): BlobStorage {
  const s3 = s3Config(process.env);
  return s3 ? new S3Storage(s3) : new LocalStorage();
}

export const storage: BlobStorage = globalForStorage.__noelonsStorage ?? (globalForStorage.__noelonsStorage = open());

/**
 * The address a browser loads a file from: our own /media, or a CDN that passes
 * on what /media gives it. Photos in Today are for people who are signed in, so
 * they never go through a CDN, which would give one to anyone with its address.
 */
export function mediaUrl(key: string | null | undefined): string | null {
  if (!key) return null;
  const base = key.startsWith("t/") ? "/media" : (process.env.MEDIA_PUBLIC_BASE_URL || "/media").replace(/\/$/, "");
  return `${base}/${key}`;
}
