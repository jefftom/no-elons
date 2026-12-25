import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { BlobStorage } from "./index";

export class LocalStorage implements BlobStorage {
  private readonly root: string;

  constructor(root = process.env.MEDIA_DIR ?? "./.data/media") {
    // Without the ignore, the build can't tell what this path is and packs the whole project, uploaded photos included.
    this.root = path.resolve(/*turbopackIgnore: true*/ root);
  }

  private resolve(key: string): string {
    const full = path.resolve(/*turbopackIgnore: true*/ this.root, key);
    if (!full.startsWith(this.root + path.sep)) throw new Error("Invalid storage key");
    return full;
  }

  async put(key: string, data: Buffer): Promise<void> {
    const full = this.resolve(key);
    await mkdir(path.dirname(full), { recursive: true });
    // Moved into place when it's whole, so a full disk or a crash can't leave half a photo.
    const partial = `${full}.partial`;
    try {
      await writeFile(partial, data);
      await rename(partial, full);
    } catch (err) {
      await rm(partial, { force: true }).catch(() => {});
      throw err;
    }
  }

  async get(key: string): Promise<Buffer | null> {
    try {
      return await readFile(this.resolve(key));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw err;
    }
  }

  async delete(key: string): Promise<void> {
    await rm(this.resolve(key), { force: true });
  }
}
