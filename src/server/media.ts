/**
 * Image pipeline. Every upload is decoded and re-encoded server-side:
 *  - format is sniffed from the bytes, never trusted from the client
 *  - EXIF orientation is applied, then ALL metadata (GPS, camera, etc.) is dropped
 *  - images are resized and stored as WebP, plus a square thumbnail for grids
 *  - the dominant colour is kept as a loading placeholder
 * Work happens at upload time, so serving is only handing over a file.
 */
import sharp, { type Metadata } from "sharp";
import { uuidv7 } from "@/lib/ids";
import { LIMITS } from "@/lib/limits";
import { discard } from "./erasure";
import { AppError } from "./errors";
import { storage } from "./storage";

const ACCEPTED = new Set(["jpeg", "png", "webp", "gif", "avif", "heif", "tiff"]);

sharp.cache(false);

export type StoredPhoto = {
  storageKey: string;
  thumbKey: string;
  width: number;
  height: number;
  color: string;
};

async function decode(input: Buffer) {
  if (input.byteLength > LIMITS.mediaBytes) {
    throw new AppError(`Images must be ${LIMITS.mediaBytes / 1024 / 1024} MB or smaller.`);
  }
  let meta: Metadata;
  try {
    meta = await sharp(input, { limitInputPixels: 60_000_000 }).metadata();
  } catch {
    throw new AppError("That file isn't an image we can read.");
  }
  if (!meta.format || !ACCEPTED.has(meta.format)) {
    throw new AppError("Upload a JPEG, PNG, WebP, GIF or AVIF image.");
  }
  // .rotate() with no args applies EXIF orientation; output has no metadata by default.
  return sharp(input, { limitInputPixels: 60_000_000, animated: false }).rotate();
}

function toHex({ r, g, b }: { r: number; g: number; b: number }): string {
  return `#${[r, g, b].map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}

function datedPrefix(kind: string): string {
  const now = new Date();
  return `${kind}/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Saves one upload's files. All of them or, if one won't save, none. */
async function save(files: Record<string, Buffer>, type = "image/webp", what = "picture"): Promise<void> {
  const results = await Promise.allSettled(Object.entries(files).map(([key, data]) => storage.put(key, data, type)));
  // Only once they've all finished: one that was still being written would survive the clean-up.
  const failed = results.find((r) => r.status === "rejected");
  if (!failed) return;
  await discard(Object.keys(files));
  console.error(`[media] couldn't save a ${what}:`, (failed.reason as Error).message);
  throw new AppError(`We couldn't save your ${what}. Try again in a minute.`, "unavailable");
}

export async function storePostPhoto(input: Buffer): Promise<StoredPhoto> {
  const image = await decode(input);
  const id = uuidv7();
  const prefix = datedPrefix("p");

  const full = await image
    .clone()
    .resize({ width: 2048, height: 2048, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 82 })
    .toBuffer({ resolveWithObject: true });
  const thumb = await image
    .clone()
    .resize({ width: 640, height: 640, fit: "cover", position: "attention" })
    .webp({ quality: 74 })
    .toBuffer();
  const { dominant } = await sharp(thumb).stats();

  const storageKey = `${prefix}/${id}.webp`;
  const thumbKey = `${prefix}/${id}_t.webp`;
  await save({ [storageKey]: full.data, [thumbKey]: thumb });
  return { storageKey, thumbKey, width: full.info.width, height: full.info.height, color: toHex(dominant) };
}

/** A video that server/video/convert.ts has made ready. */
export async function storeVideo(mp4: Buffer): Promise<string> {
  const key = `${datedPrefix("v")}/${uuidv7()}.mp4`;
  await save({ [key]: mp4 }, "video/mp4", "video");
  return key;
}

export type StoredTodayPhoto = { key: string; width: number; height: number; color: string };

/** One size is enough: it's only ever shown filling a screen. */
export async function storeTodayPhoto(input: Buffer): Promise<StoredTodayPhoto> {
  const image = await decode(input);
  const { data, info } = await image
    .resize({ width: 1440, height: 1920, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 80 })
    .toBuffer({ resolveWithObject: true });
  const { dominant } = await sharp(data).stats();
  const key = `${datedPrefix("t")}/${uuidv7()}.webp`;
  await save({ [key]: data });
  return { key, width: info.width, height: info.height, color: toHex(dominant) };
}

export type StoredLinkImage = { key: string; width: number; height: number; color: string };

/**
 * The picture on a link card. Landscape ones are cut to the usual 1.91:1 banner;
 * anything else becomes a small square. Null if it's too small to be worth showing.
 */
export async function storeLinkImage(input: Buffer): Promise<StoredLinkImage | null> {
  const image = await decode(input);
  // Measured after rotating, because EXIF can swap width and height.
  const { data, info } = await image
    .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  if (width < 100 || height < 100) return null;
  const banner = width >= 400 && width / height >= 1.3;
  const out = await sharp(data, { raw: info })
    .resize({ ...(banner ? { width: 1000, height: 524 } : { width: 320, height: 320 }), fit: "cover", position: "attention", withoutEnlargement: true })
    .webp({ quality: 78 })
    .toBuffer({ resolveWithObject: true });
  const { dominant } = await sharp(out.data).stats();
  const key = `${datedPrefix("l")}/${uuidv7()}.webp`;
  await save({ [key]: out.data });
  return { key, width: out.info.width, height: out.info.height, color: toHex(dominant) };
}

export async function storeAvatar(input: Buffer): Promise<string> {
  const image = await decode(input);
  const data = await image.resize({ width: 400, height: 400, fit: "cover", position: "attention" }).webp({ quality: 82 }).toBuffer();
  const key = `${datedPrefix("a")}/${uuidv7()}.webp`;
  await save({ [key]: data });
  return key;
}

export async function storeBanner(input: Buffer): Promise<string> {
  const image = await decode(input);
  const data = await image.resize({ width: 1500, height: 500, fit: "cover", position: "attention" }).webp({ quality: 80 }).toBuffer();
  const key = `${datedPrefix("b")}/${uuidv7()}.webp`;
  await save({ [key]: data });
  return key;
}
