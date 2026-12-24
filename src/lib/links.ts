/**
 * Which link in a post gets a preview card. Shared by the composer (what to
 * ask for) and the server (what to attach), so they can't disagree.
 */
import { tokenize } from "./text";

/** Long enough for real links, short enough to index. */
export const MAX_LINK_CHARS = 2048;

/**
 * The normalised form of a link we're willing to look up, or null. Only plain
 * web addresses qualify: a real domain name, the standard port, no password.
 * This is the cheap half of the rules; server/safe-fetch.ts checks where the
 * name actually points.
 */
export function previewableUrl(raw: string): string | null {
  if (raw.length > MAX_LINK_CHARS) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  // `port` is empty when it's the scheme's default.
  if (url.username || url.password || url.port) return null;
  // The last label needs a letter. That rules out "localhost" and every spelling of an IP address.
  if (!/\.[a-z0-9-]*[a-z][a-z0-9-]*$/.test(url.hostname)) return null;
  return url.href.length <= MAX_LINK_CHARS ? url.href : null;
}

/** The link a post's card is about: the first one that can have a card. */
export function firstLink(body: string): string | null {
  for (const token of tokenize(body)) {
    const url = token.type === "link" ? previewableUrl(token.href) : null;
    if (url) return url;
  }
  return null;
}
