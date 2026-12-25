import { inArray, sql } from "drizzle-orm";
import { db, type Executor } from "./db";
import { filesToErase } from "./db/schema";
import { storage } from "./storage";

/**
 * Getting rid of members' files. "Deleted" has to be true of the photo as well
 * as the post, even if the storage is down at that moment or the server stops
 * halfway. So a file goes on a list in the same transaction that lets go of it,
 * and only comes off once it's really gone.
 */
type Keys = Array<string | null | undefined>;

const present = (keys: Keys) => [...new Set(keys.filter((k): k is string => !!k))];

/** How many files are deleted at the same time. */
const AT_ONCE = 8;
/** How many a request deletes before answering. The rest go within ten minutes. */
const WHILE_YOU_WAIT = 100;
const BATCH = 200;
/** How long someone waits for slow storage. The deleting carries on without them. */
const PATIENCE_MS = 5000;

/** Call this in the transaction that lets go of the files. */
export async function eraseLater(tx: Executor, keys: Keys): Promise<void> {
  const rows = present(keys).map((key) => ({ key }));
  for (let i = 0; i < rows.length; i += 1000) await tx.insert(filesToErase).values(rows.slice(i, i + 1000)).onConflictDoNothing();
}

async function erase(keys: string[]): Promise<{ erased: number; failed: number }> {
  const left = [...keys];
  const gone: string[] = [];
  let problem: Error | null = null;
  const work = async () => {
    for (let key; (key = left.pop()) !== undefined; ) {
      try {
        await storage.delete(key);
        gone.push(key);
      } catch (err) {
        problem = err as Error;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, keys.length) }, work));
  if (gone.length) await db.delete(filesToErase).where(inArray(filesToErase.key, gone));
  const failed = keys.length - gone.length;
  if (problem) console.error(`[erasure] couldn't delete ${failed} ${failed === 1 ? "file" : "files"}; trying again soon:`, (problem as Error).message);
  return { erased: gone.length, failed };
}

/** Call this once that transaction is through. Never throws: what's left is still on the list. */
export async function eraseNow(keys: Keys): Promise<void> {
  const work = erase(present(keys).slice(0, WHILE_YOU_WAIT)).catch((err) => {
    console.error("[erasure] couldn't take files off the list:", (err as Error).message);
  });
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([work, new Promise((done) => (timer = setTimeout(done, PATIENCE_MS)))]);
  clearTimeout(timer);
}

/** For files that were saved for something that then didn't happen. Never throws, so the first problem is the one people hear about. */
export async function discard(keys: Keys): Promise<void> {
  try {
    await eraseLater(db, keys);
  } catch (err) {
    console.error("[erasure] couldn't list files to erase:", (err as Error).message);
  }
  await eraseNow(keys);
}

/** Try what's left on the list. One that failed waits five minutes, so it can't hold up the rest. */
export async function sweepFiles(): Promise<number> {
  let total = 0;
  for (;;) {
    const rows = await db.execute<{ key: string }>(sql`
      update files_to_erase set tried_at = now()
      where key in (
        select key from files_to_erase
        where tried_at is null or tried_at < now() - interval '5 minutes'
        order by tried_at nulls first, added_at
        limit ${BATCH}
        for update skip locked
      )
      returning key
    `);
    if (!rows.length) return total;
    total += (await erase(rows.map((r) => r.key))).erased;
  }
}
