import { createTransport } from "nodemailer";
import type { Email, EmailSender } from "./index";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export class SmtpSender implements EmailSender {
  private readonly transport;

  constructor(
    url: string,
    private readonly from: string,
  ) {
    const { hostname, searchParams } = new URL(url);
    this.transport = createTransport({
      url,
      // Never send a reset link in the clear. A relay on a private network can opt out with ?requireTLS=false.
      ...(LOCAL_HOSTS.has(hostname) || searchParams.has("requireTLS") ? {} : { requireTLS: true }),
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
      disableFileAccess: true,
      disableUrlAccess: true,
    });
  }

  async check(): Promise<void> {
    await this.transport.verify();
  }

  async send({ to, subject, text }: Email): Promise<void> {
    await this.transport.sendMail({
      from: this.from,
      // As an object, so an odd address can't be read as a list of several.
      to: { name: "", address: to },
      subject,
      text,
      headers: { "Auto-Submitted": "auto-generated" },
    });
  }
}
