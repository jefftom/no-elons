/** What our emails say. Only ever mention a username: display names can contain anything. */
import type { Email } from "./index";

type Recipient = { email: string; username: string };

// Never from the request's Host header, which a stranger can set to point the link at their own site.
const link = (path: string) => new URL(path, process.env.PUBLIC_URL ?? "http://localhost:3000").href;

export function passwordResetEmail({ email, username }: Recipient, token: string): Email {
  return {
    to: email,
    subject: "Reset your NoElons password",
    text: `Hi @${username},

Someone asked to reset the password for your NoElons account. If that was you, choose a new one here:

${link(`/reset/${token}`)}

The link works once, for one hour.

If it wasn't you, ignore this email. Your password hasn't changed.`,
  };
}

export function passwordChangedEmail({ email, username }: Recipient): Email {
  return {
    to: email,
    subject: "Your NoElons password was changed",
    text: `Hi @${username},

The password for your NoElons account was just changed, and every device was signed out.

If that was you, there's nothing to do. If it wasn't, take your account back by resetting the password now:

${link("/forgot")}`,
  };
}
