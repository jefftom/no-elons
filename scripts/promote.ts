/**
 * Give an account moderator or admin powers, or take them away. The change is
 * published in the transparency log.
 *   npm run promote -- <username> [moderator|admin|user]
 */
import { sql } from "../src/server/db";
import { AppError } from "../src/server/errors";
import { setRole } from "../src/server/services/moderation";

const [username, role = "moderator"] = process.argv.slice(2);
if (!username || (role !== "user" && role !== "moderator" && role !== "admin")) {
  console.error("Usage: npm run promote -- <username> [moderator|admin|user]");
  process.exit(1);
}
try {
  await setRole(username, role);
  console.log(`✓ @${username} is now ${role}. This is in the public log at /transparency.`);
} catch (err) {
  if (!(err instanceof AppError)) throw err;
  console.error(`✗ ${err.message}`);
  process.exitCode = 1;
} finally {
  await sql.end();
}
