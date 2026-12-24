import { after } from "next/server";
import { canSendEmail, sendEmail } from "@/server/email";
import { passwordChangedEmail } from "@/server/email/messages";

/** Lets the owner know, in case it wasn't them. Sent after the response, and never fails the change itself. */
export function tellPasswordChanged(user: { email: string; username: string }) {
  if (!canSendEmail()) return;
  after(() => sendEmail(passwordChangedEmail(user)).catch((err) => console.error("[password changed] couldn't send the notice:", (err as Error).message)));
}
