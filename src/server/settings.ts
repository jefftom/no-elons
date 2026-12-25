/**
 * What has to be right before other people can use a production server. In
 * development every setting has a convenient default, and some of those would be
 * dangerous on a real site, so production refuses to start with them.
 *
 * Messages never include a setting's value where it could hold a password.
 */
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export const isLocalHost = (host: string) => LOCAL_HOSTS.has(host.toLowerCase());

/** The site's address as people type it, without the https:// part. */
export const siteHost = () => new URL(process.env.PUBLIC_URL ?? "http://localhost:3000").host;

/** The seeded accounts' password. It's in the README, so everyone knows it. */
export const DEMO_PASSWORD = "noelons-demo";

type Settings = Record<string, string | undefined>;

export function checkSettings(env: Settings): { problems: string[]; warnings: string[] } {
  const problems: string[] = [];
  const warnings: string[] = [];

  const site = env.PUBLIC_URL && URL.canParse(env.PUBLIC_URL) ? new URL(env.PUBLIC_URL) : null;
  if (!env.PUBLIC_URL) problems.push("PUBLIC_URL is missing. Set it to the site's address, like https://example.com.");
  else if (!site || !/^https?:$/.test(site.protocol)) problems.push("PUBLIC_URL isn't a web address. It should look like https://example.com.");
  else if (site.origin !== env.PUBLIC_URL) problems.push(`PUBLIC_URL should be just ${site.origin}, with nothing after it.`);

  if (!env.DATABASE_URL) problems.push("DATABASE_URL is missing. Set it to your Postgres connection string.");
  else if (!/^postgres(ql)?:\/\//.test(env.DATABASE_URL)) problems.push("DATABASE_URL should start with postgres://.");

  if (env.SMTP_URL && !(URL.canParse(env.SMTP_URL) && /^smtps?:\/\//.test(env.SMTP_URL))) {
    problems.push("SMTP_URL isn't valid. It should look like smtps://user:password@smtp.example.com.");
  }
  if (env.EMAIL_FROM && !/^([^<>]*<)?[^\s<>@]+@[^\s<>@]+>?$/.test(env.EMAIL_FROM.trim())) {
    problems.push("EMAIL_FROM isn't valid. It should look like NoElons <hello@example.com>.");
  }
  for (const name of ["DATABASE_POOL_MAX", "TRUST_PROXY_HOPS"]) {
    if (env[name] && !/^[1-9]\d*$/.test(env[name])) problems.push(`${name} should be a whole number, 1 or more.`);
  }

  if (site && isLocalHost(site.hostname)) {
    warnings.push(`PUBLIC_URL is ${site.origin}, so this server only checks what it needs to run on your own computer. Don't let other people use it.`);
  } else {
    if (site?.protocol === "http:") problems.push("PUBLIC_URL has to start with https://. Without it, anyone on the same network can take over a member's session.");
    if (/\/\/noelons:noelons@/.test(env.DATABASE_URL ?? "")) problems.push("DATABASE_URL uses the example password from this repository. Give the database its own.");
    if (env.NOELONS_DISABLE_RATE_LIMIT === "1") problems.push("NOELONS_DISABLE_RATE_LIMIT is on. It's only for tests: it lets anyone guess passwords as fast as they like.");
    if (env.SMTP_URL && /@resend\.dev>?\s*$/i.test(env.EMAIL_FROM ?? "")) {
      problems.push("EMAIL_FROM uses resend.dev, which only delivers to you. Members couldn't confirm their address, so nobody new could post. Use your own domain.");
    }
    if (!env.SMTP_URL) warnings.push("SMTP_URL isn't set, so members can't reset a forgotten password, and don't have to confirm their email address.");
    if (!env.MEDIA_DIR) warnings.push("MEDIA_DIR isn't set, so photos are saved inside the app's own folder. Deploying again may delete them.");
  }
  return { problems, warnings };
}
