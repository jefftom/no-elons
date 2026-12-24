/** What a web page says about itself: Open Graph tags first, then Twitter's, then plain HTML. */
import { Parser } from "htmlparser2";
import { safeFetch, type Network } from "./safe-fetch";

export type PageCard = { title: string; description: string; image: string | null };

const TITLE_CHARS = 200;
const DESCRIPTION_CHARS = 300;

/**
 * One tidy line. Drops control characters, and the invisible ones that reorder
 * text ("bidi" overrides), which are only useful for disguising what it says.
 */
function clean(text: string, max: number): string {
  const line = text
    .replace(/[\u200B\u2060\uFEFF\u202A-\u202E\u2066-\u2069]/g, "")
    .replace(/[\p{Cc}\s]+/gu, " ")
    .trim();
  const chars = [...line];
  return chars.length > max ? `${chars.slice(0, max - 1).join("").trimEnd()}…` : line;
}

export function parsePage(html: string, pageUrl: string): PageCard | null {
  const meta = new Map<string, string>();
  let title = "";
  let titleState: "before" | "inside" | "done" = "before";
  let svg = 0; // icons have <title>s too
  const parser = new Parser({
    onopentag(name, attrs) {
      if (name === "svg") svg++;
      else if (name === "title" && !svg && titleState === "before") titleState = "inside";
      else if (name === "meta") {
        const key = (attrs.property ?? attrs.name ?? "").trim().toLowerCase();
        const content = attrs.content?.trim();
        if (key && content && !meta.has(key)) meta.set(key, content);
      }
    },
    ontext(text) {
      if (titleState === "inside") title += text;
    },
    onclosetag(name) {
      if (name === "svg") svg--;
      else if (name === "title" && titleState === "inside") titleState = "done";
    },
  });
  parser.write(html);
  parser.end();

  const first = (max: number, ...candidates: Array<string | undefined>) => {
    for (const c of candidates) {
      const text = clean(c ?? "", max);
      if (text) return text;
    }
    return "";
  };
  const heading = first(TITLE_CHARS, meta.get("og:title"), meta.get("twitter:title"), title);
  if (!heading) return null;

  const src = ["og:image:secure_url", "og:image", "og:image:url", "twitter:image", "twitter:image:src"]
    .map((k) => meta.get(k))
    .find((v) => !!v);
  return {
    title: heading,
    description: first(DESCRIPTION_CHARS, meta.get("og:description"), meta.get("twitter:description"), meta.get("description")),
    image: src && URL.canParse(src, pageUrl) ? new URL(src, pageUrl).href : null,
  };
}

/** Bytes → text, in whatever encoding the page says it's in. */
export function decodeHtml(body: Buffer, contentType: string): string {
  const label =
    /charset=["']?([\w-]+)/i.exec(contentType)?.[1] ??
    /<meta[^>]+charset=["']?([\w-]+)/i.exec(body.subarray(0, 2048).toString("latin1"))?.[1];
  try {
    return new TextDecoder(label ?? "utf-8").decode(body);
  } catch {
    return new TextDecoder().decode(body);
  }
}

/** Fetch a page and read its card. Everything we need is in the <head>, so stop there. */
export async function readPage(url: string, signal: AbortSignal, network?: Network): Promise<{ url: string; card: PageCard } | null> {
  const page = await safeFetch(url, {
    signal,
    network,
    accept: "text/html, application/xhtml+xml",
    wants: (type) => /^(text\/html|application\/xhtml\+xml)\b/.test(type),
    maxBytes: 1024 * 1024,
    whenTooBig: "truncate",
    until: /<\/head\s*>|<body[\s>]/i,
  });
  const card = parsePage(decodeHtml(page.body, page.contentType), page.url);
  return card && { url: page.url, card };
}

export async function readImage(url: string, signal: AbortSignal, network?: Network): Promise<Buffer> {
  const image = await safeFetch(url, {
    signal,
    network,
    accept: "image/webp, image/png, image/jpeg, image/*;q=0.8",
    // Mislabelled images are common. The decoder goes by the bytes anyway.
    wants: (type) => !type || /^(image\/|application\/octet-stream|binary\/octet-stream)/.test(type),
    maxBytes: 5 * 1024 * 1024,
    whenTooBig: "refuse",
  });
  return image.body;
}
