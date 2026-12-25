import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { isValidKey } from "./index";
import type { S3Storage } from "./s3";

export type CopyResult = { copied: number; already: number; ignored: string[]; failed: Array<{ key: string; error: unknown }> };

const AT_ONCE = 8;

/**
 * Copies a folder of members' files into a bucket under the same names. Safe to
 * stop and run again: what's already there, at the same size, isn't sent twice.
 * Nothing is deleted from the folder.
 */
export async function copyToBucket(folder: string, bucket: S3Storage, progress: (done: number, of: number) => void = () => {}): Promise<CopyResult> {
  const root = path.resolve(folder);
  const files = (await readdir(root, { recursive: true, withFileTypes: true }))
    .filter((f) => f.isFile())
    .map((f) => path.relative(root, path.join(f.parentPath, f.name)).split(path.sep).join("/"));
  const result: CopyResult = { copied: 0, already: 0, ignored: files.filter((f) => !isValidKey(f)), failed: [] };
  const left = files.filter(isValidKey).sort();
  const total = left.length;

  const work = async () => {
    for (let key; (key = left.shift()) !== undefined; ) {
      try {
        const { size } = await stat(path.join(root, key));
        if ((await bucket.size(key)) === size) result.already++;
        else {
          await bucket.put(key, await readFile(path.join(root, key)), "image/webp");
          result.copied++;
        }
      } catch (error) {
        result.failed.push({ key, error });
      }
      progress(result.copied + result.already + result.failed.length, total);
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, total) }, work));
  return result;
}
