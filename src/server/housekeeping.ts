import { sweepFiles } from "./erasure";
import { sweepToday } from "./services/today";
import { sweepVideos } from "./services/videos";

const EVERY_MS = 10 * 60_000;

/**
 * Chores that can't wait for a visitor to set them off. A timer in the app is
 * enough while there's one server. With several they'd only repeat harmlessly,
 * and the worker (docs/ROADMAP.md) will take them over.
 */
export function startHousekeeping(): void {
  const once = globalThis as unknown as { __noelonsHousekeeping?: NodeJS.Timeout };
  if (once.__noelonsHousekeeping) return;
  const chore = (what: string, job: () => Promise<unknown>) =>
    job().catch((err) => {
      const cause = (err as Error).cause ?? err; // Drizzle's own message is only the query.
      console.error(`[housekeeping] couldn't ${what}; trying again in ten minutes:`, (cause as Error).message);
    });
  const run = () => {
    void chore("erase what has expired in Today", sweepToday);
    void chore("erase videos nobody posted", sweepVideos);
    void chore("erase files that are no longer used", sweepFiles);
  };
  run();
  once.__noelonsHousekeeping = setInterval(run, EVERY_MS).unref();
}
