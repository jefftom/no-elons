import { sql } from "drizzle-orm";
import { db } from "./db";

let checking: Promise<boolean> | null = null;

/** Whether the database answers in time. Callers share one query, so asking a lot can't tie up connections. */
export function databaseReady(timeoutMs = 2000, ask: () => Promise<unknown> = () => db.execute(sql`select 1`)): Promise<boolean> {
  checking ??= new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(false), timeoutMs);
    ask()
      .then(
        () => resolve(true),
        () => resolve(false),
      )
      .finally(() => clearTimeout(timer));
  }).finally(() => {
    checking = null;
  });
  return checking;
}
