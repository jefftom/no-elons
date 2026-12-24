/**
 * Sends one real email with your settings, and says what to fix if it can't.
 *   npm run email:test -- you@example.com
 */
import { from, sendEmail } from "../src/server/email";
import { explainEmailError } from "../src/server/email/explain";
import { testEmail } from "../src/server/email/messages";
import { checkSettings } from "../src/server/settings";

function stop(message: string): never {
  console.error(`✗ ${message}`);
  process.exit(1);
}

const to = process.argv[2];
if (!to?.includes("@")) stop("Say who to send it to: npm run email:test -- you@example.com");
if (!process.env.SMTP_URL) stop('SMTP_URL isn\'t set in .env. See "Setting up email" in the README.');
const problem = checkSettings(process.env).problems.find((p) => /^(SMTP_URL|EMAIL_FROM|PUBLIC_URL)/.test(p));
if (problem) stop(problem);

const { hostname } = new URL(process.env.SMTP_URL);
console.log(`Sending to ${to}\n  as      ${from()}\n  through ${hostname}`);
try {
  await sendEmail(testEmail(to));
} catch (err) {
  stop(explainEmailError(err));
}
console.log(`✓ ${hostname} accepted it. It should arrive within a minute. If it doesn't, look in the spam folder.`);
