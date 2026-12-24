import type { Email, EmailSender } from "./index";

/** Development only: shows the message in the terminal instead of sending it. */
export class ConsoleSender implements EmailSender {
  async check(): Promise<void> {}

  async send({ to, subject, text }: Email): Promise<void> {
    console.log(`\n── email (not sent, SMTP_URL isn't set) ──\nTo: ${to}\nSubject: ${subject}\n\n${text}\n──────────\n`);
  }
}
