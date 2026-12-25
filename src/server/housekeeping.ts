import { sweepToday } from "./services/today";

const EVERY_MS = 10 * 60_000;

/**
 * Chores that can't wait for a visitor to set them off. A timer in the app is
 * enough while there's one server. With several they'd only repeat harmlessly,
 * and the worker (docs/ROADMAP.md) will take them over.
 */
export function startHousekeeping(): void {
  const once = globalThis as unknown as { __noelonsHousekeeping?: NodeJS.Timeout };
  if (once.__noelonsHousekeeping) return;
  const run = () => {
    sweepToday().catch((err) => {
      const cause = (err as Error).cause ?? err; // Drizzle's own message is only the query.
      console.error("[housekeeping] couldn't erase what has expired in Today; trying again in ten minutes:", (cause as Error).message);
    });
  };
  run();
  once.__noelonsHousekeeping = setInterval(run, EVERY_MS).unref();
}
