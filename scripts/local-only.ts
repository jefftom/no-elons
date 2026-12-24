import { isLocalHost } from "../src/server/settings";

/**
 * Stops a script meant for a demo database from running against a real one,
 * which is easy to do by accident with the wrong DATABASE_URL in .env.
 * `hosts` comes from the connected client, so it's where it would really go.
 */
export function requireLocalDatabase(hosts: string[], doing: string): void {
  const remote = hosts.filter((h) => !isLocalHost(h));
  if (!remote.length || process.env.ALLOW_REMOTE_DATABASE === remote.join(",")) return;
  console.error(`Refusing to ${doing} on ${remote.join(", ")}: it isn't on this computer.`);
  console.error(`If that's really what you want, set ALLOW_REMOTE_DATABASE=${remote.join(",")}`);
  process.exit(1);
}
