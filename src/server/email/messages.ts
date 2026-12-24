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

/** For a new member, and for a member moving to a new address. */
export function confirmAddressEmail({ email, username }: Recipient, token: string): Email {
  return {
    to: email,
    subject: "Confirm your email for NoElons",
    text: `Hi @${username},

You're using this email address for your NoElons account. Confirm it's yours here:

${link(`/confirm/${token}`)}

The link works for 24 hours.

If you don't have a NoElons account called @${username}, ignore this email and don't open the link.`,
  };
}

/** To the old address, while its owner can still stop the change. */
export function emailChangeRequestedEmail({ email, username }: Recipient): Email {
  return {
    to: email,
    subject: "Your NoElons email address is about to change",
    text: `Hi @${username},

Someone asked to move your NoElons account to a different email address. It will change once they confirm the new one.

If that was you, there's nothing to do here. If it wasn't, someone knows your password. Reset it now, which also cancels the change:

${link("/forgot")}`,
  };
}

/** Sent by `npm run email:test`. */
export function testEmail(to: string): Email {
  return {
    to,
    subject: "NoElons can send email",
    text: `It works. Password resets, address confirmations and urgent report alerts will arrive like this one.

Links in those emails will start with ${link("/")}

If that isn't your site's address, change PUBLIC_URL.`,
  };
}

/** Says nothing about the report itself: it can be distressing, and it names people. */
export function urgentReportEmail({ email, username }: Recipient): Email {
  return {
    to: email,
    subject: "Urgent report on NoElons",
    text: `Hi @${username},

Someone just sent an urgent report: a threat, someone's private information, intimate images or child safety. It's at the top of the queue:

${link("/admin")}

More may arrive in the next few minutes without another email.`,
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
