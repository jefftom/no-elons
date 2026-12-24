import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { explainEmailError } from "@/server/email/explain";
import { passwordChangedEmail, passwordResetEmail } from "@/server/email/messages";
import { SmtpSender } from "@/server/email/smtp";
import { startSmtp } from "./smtp";

const EMAIL = { to: "maya@example.com", subject: "Hello", text: "Hi there" };

describe("choosing how to send", () => {
  const load = async (env: Record<string, string | undefined>) => {
    vi.resetModules();
    delete (globalThis as { __noelonsEmail?: unknown }).__noelonsEmail;
    for (const key of ["SMTP_URL", "PUBLIC_URL", "EMAIL_FROM", "NODE_ENV"]) vi.stubEnv(key, env[key]);
    return import("@/server/email");
  };
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    delete (globalThis as { __noelonsEmail?: unknown }).__noelonsEmail;
  });

  it("prints to the terminal in development", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const email = await load({ NODE_ENV: "development" });
    expect(email.canSendEmail()).toBe(true);
    await email.sendEmail(EMAIL);
    expect(log.mock.calls[0][0]).toContain("Hi there");
  });

  it("never prints in production, where a reset link in the logs would work", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const email = await load({ NODE_ENV: "production", PUBLIC_URL: "https://noelons.example" });
    expect(email.canSendEmail()).toBe(false);
    await expect(email.sendEmail(EMAIL)).rejects.toThrow("isn't set up");
    expect(log).not.toHaveBeenCalled();
  });

  it("won't send links from a production site that doesn't know its own address", async () => {
    expect((await load({ NODE_ENV: "production", SMTP_URL: "smtp://127.0.0.1:1" })).canSendEmail()).toBe(false);
  });

  it("delivers over SMTP, from the site's own domain unless told otherwise", async () => {
    const smtp = await startSmtp();
    try {
      const env = { NODE_ENV: "production", SMTP_URL: smtp.url, PUBLIC_URL: "https://noelons.example" };
      await (await load(env)).sendEmail(EMAIL);
      await (await load({ ...env, EMAIL_FROM: "Hello <hi@other.example>" })).sendEmail(EMAIL);
      expect(smtp.received).toHaveLength(2);
      expect(smtp.received[0].to).toEqual(["maya@example.com"]);
      expect(smtp.received[0].data).toMatch(/^From: NoElons <no-reply@noelons\.example>$/m);
      expect(smtp.received[0].data).toMatch(/^Auto-Submitted: auto-generated$/m);
      expect(smtp.received[0].data).toContain("Hi there");
      expect(smtp.received[1].data).toMatch(/^From: Hello <hi@other\.example>$/m);
    } finally {
      await smtp.stop();
    }
  });
});

describe("explaining what went wrong", () => {
  const login = (line: string) => (/^EHLO/i.test(line) ? "250-test\r\n250 AUTH PLAIN" : undefined);
  const problem = async (url: string, act: "send" | "check" = "send") => {
    const sender = new SmtpSender(url, "a@noelons.example");
    return (act === "send" ? sender.send(EMAIL) : sender.check()).then(() => "worked", explainEmailError);
  };
  const against = async (answer: (line: string) => string | undefined, act?: "send" | "check") => {
    const smtp = await startSmtp("127.0.0.1", answer);
    try {
      return await problem(smtp.url.replace("//", "//resend:s3cret@"), act);
    } finally {
      await smtp.stop();
    }
  };

  it("points at the setting to fix", async () => {
    const wrongKey = (l: string) => (/^AUTH/i.test(l) ? "535 API key is invalid" : login(l));
    for (const act of ["send", "check"] as const) expect(await against(wrongKey, act)).toMatch(/username or password.*API key is invalid/);
    const loggedIn = (l: string) => (/^AUTH/i.test(l) ? "235 OK" : login(l));
    expect(await against(loggedIn, "check")).toBe("worked");
    expect(await against(loggedIn)).toBe("worked");
    for (const refused of [/^MAIL/i, /^RCPT/i, /^\.$/]) {
      expect(await against((l) => (refused.test(l) ? "550 The domain is not verified" : loggedIn(l)))).toMatch(/refused the message.*domain is not verified.*EMAIL_FROM/);
    }
    expect(await problem("smtp://127.0.0.1:1")).toMatch(/Nothing is listening/);
    const plain = await startSmtp();
    expect(await problem(plain.url.replace("smtp:", "smtps:"))).toMatch(/secure connection/);
    await plain.stop();
  });

  it("never repeats the password", async () => {
    expect(await against((l) => (/^AUTH/i.test(l) ? "535 no" : login(l)))).not.toContain("s3cret");
  });
});

describe("SMTP safety", () => {
  it("refuses to send unencrypted to another machine, unless that's asked for", async () => {
    // 127.0.0.2 is still this computer, but isn't on the list of local names, so it stands in for a remote one.
    const smtp = await startSmtp("127.0.0.2");
    try {
      await expect(new SmtpSender(smtp.url, "a@noelons.example").send(EMAIL)).rejects.toThrow();
      expect(smtp.received).toHaveLength(0);
      await new SmtpSender(`${smtp.url}?requireTLS=false`, "a@noelons.example").send(EMAIL);
      expect(smtp.received).toHaveLength(1);
    } finally {
      await smtp.stop();
    }
  });

  it("treats an address as one recipient, however it's written", async () => {
    const smtp = await startSmtp();
    try {
      await new SmtpSender(smtp.url, "a@noelons.example").send({ ...EMAIL, to: "a@x.example,b@y.example" }).catch(() => {});
      expect(smtp.received.flatMap((m) => m.to)).not.toContain("b@y.example");
    } finally {
      await smtp.stop();
    }
  });
});

describe("messages", () => {
  beforeEach(() => void vi.stubEnv("PUBLIC_URL", "https://noelons.example"));
  afterEach(() => void vi.unstubAllEnvs());
  const maya = { email: "maya@example.com", username: "maya" };

  it("links to our own address", () => {
    const reset = passwordResetEmail(maya, "abc");
    expect(reset.to).toBe("maya@example.com");
    expect(reset.text).toContain("\nhttps://noelons.example/reset/abc\n");
    expect(passwordChangedEmail(maya).text).toMatch(/\nhttps:\/\/noelons\.example\/forgot$/);
  });
});
