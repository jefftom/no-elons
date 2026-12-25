import { and, isNull, ne } from "drizzle-orm";
import { verifyPassword } from "./auth/password";
import { db } from "./db";
import { users } from "./db/schema";
import { canSendEmail, checkEmail } from "./email";
import { explainEmailError } from "./email/explain";
import { videoProblem } from "./video/convert";
import { checkSettings, DEMO_PASSWORD, isLocalHost } from "./settings";

/** Moderators and admins anyone could log in as, because they still have the password from the README. */
export async function staffWithDemoPassword(): Promise<string[]> {
  const staff = await db
    .select({ username: users.username, passwordHash: users.passwordHash })
    .from(users)
    .where(and(ne(users.role, "user"), isNull(users.suspendedAt)));
  const found: string[] = [];
  for (const s of staff) if (await verifyPassword(s.passwordHash, DEMO_PASSWORD)) found.push(s.username);
  return found;
}

/** Runs once, before a production server answers its first request. */
export async function checkStartup(): Promise<void> {
  const { problems, warnings } = checkSettings(process.env);
  if (!problems.length && !isLocalHost(new URL(process.env.PUBLIC_URL!).hostname)) {
    try {
      for (const name of await staffWithDemoPassword()) {
        problems.push(`@${name} is staff and still has the demo password, which is public. Change it, or remove their role with: npm run promote -- ${name} user`);
      }
    } catch (err) {
      // The database may only be slow to start. /api/ready reports whether it's there.
      const cause = (err as Error).cause ?? err; // Drizzle's own message is only the query.
      console.error("[startup] couldn't check staff passwords:", (cause as { code?: string }).code ?? (cause as Error).message);
    }
  }
  if (!problems.length) {
    // Only loaded now: with half the bucket's settings missing it can't be, and those are among the problems.
    const { bucketProblem } = await import("./storage/check");
    const found = await bucketProblem();
    if (found) problems.push(found);
  }
  for (const w of warnings) console.warn(`[startup] ${w}`);
  if (!problems.length) {
    // These don't hold up the start: the site works without email or videos, but whoever runs it should know.
    videoProblem().then((what) => what && console.warn(`[startup] members can't post videos. ${what}`), () => {});
    if (canSendEmail()) checkEmail().catch((err) => console.error(`[startup] email isn't working. ${explainEmailError(err)}`));
    return;
  }
  console.error(`\nNoElons can't start:\n${problems.map((p) => `  ✗ ${p}`).join("\n")}\n\nSee "Going live" in the README.\n`);
  process.exit(1);
}
