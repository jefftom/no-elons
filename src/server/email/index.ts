/**
 * Outgoing email.
 *
 * The app talks to `sendEmail` only. Set SMTP_URL to deliver through any
 * provider (they all speak SMTP). Without it, development prints messages to
 * the terminal and production doesn't send: printing would put working reset
 * links in the server's logs.
 */
import { ConsoleSender } from "./console";
import { SmtpSender } from "./smtp";

export interface Email {
  to: string;
  subject: string;
  /** Plain text only. No HTML means no tracking pixels and nothing to escape. */
  text: string;
}

export interface EmailSender {
  send(email: Email): Promise<void>;
  /** Logs in without sending anything. Throws if that fails. */
  check(): Promise<void>;
}

function createSender(): EmailSender | null {
  // Links in emails are built from PUBLIC_URL, so without it they'd point at localhost.
  if (process.env.SMTP_URL && process.env.PUBLIC_URL) return new SmtpSender(process.env.SMTP_URL, from());
  return process.env.NODE_ENV === "production" ? null : new ConsoleSender();
}

/** Who our emails come from. */
export function from(): string {
  return process.env.EMAIL_FROM || `NoElons <no-reply@${new URL(process.env.PUBLIC_URL!).hostname}>`;
}

const globalForEmail = globalThis as unknown as { __noelonsEmail?: EmailSender | null };

function current(): EmailSender | null {
  if (globalForEmail.__noelonsEmail === undefined) globalForEmail.__noelonsEmail = createSender();
  return globalForEmail.__noelonsEmail;
}

export function canSendEmail(): boolean {
  return current() !== null;
}

export async function sendEmail(email: Email): Promise<void> {
  const sender = current();
  if (!sender) throw new Error("Email isn't set up: SMTP_URL and PUBLIC_URL are both needed.");
  await sender.send(email);
}

export async function checkEmail(): Promise<void> {
  await current()?.check();
}
