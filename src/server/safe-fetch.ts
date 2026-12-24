/**
 * Fetching addresses that strangers typed, without letting them borrow our
 * place on the network (SSRF).
 *
 *  - Only plain web URLs (lib/links.ts), checked again on every redirect.
 *  - The name is resolved once, every address it has must be on the public
 *    internet, and the connection goes to exactly those addresses. A name that
 *    changes its answer between the check and the connection gains nothing.
 *  - One deadline for the whole trip, and a size cap on what comes out of
 *    decompression, not on what goes in.
 *  - No cookies, no referrer, no connection reuse.
 */
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP } from "node:net";
import { pipeline, type Readable } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import { previewableUrl } from "@/lib/links";

/** Not on the public internet, or public but special. IANA special-purpose registries, plus one cloud's extra. */
const reserved = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10], // carrier-grade NAT, and some clouds' metadata
  ["127.0.0.0", 8],
  ["169.254.0.0", 16], // link-local, and most clouds' metadata
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
  ["168.63.129.16", 32], // Azure's internal endpoint has a public-looking address
] as const) {
  reserved.addSubnet(net, bits, "ipv4");
}
// Ranges inside 2000::/3 that can smuggle an IPv4 address, or aren't real hosts.
for (const [net, bits] of [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20],
] as const) {
  reserved.addSubnet(net, bits, "ipv6");
}
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");

export function isPublicAddress(address: string): boolean {
  if (address.includes("%")) return false; // scoped to one of our own interfaces
  switch (isIP(address)) {
    case 4:
      return !reserved.check(address, "ipv4");
    case 6:
      // An allowlist: loopback, private, and IPv4-in-IPv6 forms all fall outside it.
      return globalV6.check(address, "ipv6") && !reserved.check(address, "ipv6");
    default:
      return false;
  }
}

/** How to reach a host. Tests swap in a local server; everything else uses the internet. */
export type Network = {
  resolve: (hostname: string) => Promise<LookupAddress[]>;
  allows: (address: string) => boolean;
  port?: number;
};

export const INTERNET: Network = {
  resolve: (hostname) =>
    new Promise((resolve, reject) => {
      dnsLookup(hostname, { all: true }, (err, addresses) => (err ? reject(err) : resolve(addresses)));
    }),
  allows: isPublicAddress,
};

/** Couldn't or wouldn't fetch it. Callers show no card; the reason is for logs and tests. */
export class FetchRefused extends Error {}

const MAX_REDIRECTS = 5;
const DECODERS: Record<string, () => NodeJS.ReadWriteStream> = {
  gzip: createGunzip,
  "x-gzip": createGunzip,
  deflate: createInflate,
  br: createBrotliDecompress,
};

export type SafeFetchOptions = {
  signal: AbortSignal;
  accept: string;
  /** Checked before any of the body is read. */
  wants: (contentType: string) => boolean;
  maxBytes: number;
  /** Over `maxBytes`: keep what we have, or give up. */
  whenTooBig: "truncate" | "refuse";
  /** Stop early once this has gone past. */
  until?: RegExp;
  network?: Network;
};

export type Fetched = { url: string; contentType: string; body: Buffer };

/** Rejects as soon as the deadline passes, for steps that can't be cancelled themselves. */
function orAbort<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) return abort();
    signal.addEventListener("abort", abort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

async function request(url: URL, { signal, accept, network = INTERNET }: SafeFetchOptions): Promise<http.IncomingMessage> {
  const addresses = await orAbort(network.resolve(url.hostname), signal);
  if (!addresses.length || !addresses.every((a) => network.allows(a.address))) {
    throw new FetchRefused(`${url.hostname} isn't on the public internet`);
  }
  return new Promise((resolve, reject) => {
    const req = (url.protocol === "https:" ? https : http).request(
      url,
      {
        agent: false,
        port: network.port,
        signal,
        // Connect to what was just checked. Don't look it up again.
        lookup: (_host, options, done) =>
          options.all ? done(null, addresses) : done(null, addresses[0].address, addresses[0].family),
        headers: {
          Accept: accept,
          "Accept-Encoding": "gzip, br, deflate",
          "Accept-Language": "en;q=0.8, *;q=0.5",
          "User-Agent": `Mozilla/5.0 (compatible; NoElonsBot/1.0; link previews; +${process.env.PUBLIC_URL ?? "http://localhost:3000"})`,
        },
      },
      resolve,
    );
    req.on("error", reject);
    req.end();
  });
}

async function readBody(res: http.IncomingMessage, { maxBytes, whenTooBig, until }: SafeFetchOptions): Promise<Buffer> {
  const encoding = (res.headers["content-encoding"] ?? "identity").trim().toLowerCase();
  let stream: Readable = res;
  if (encoding !== "identity" && encoding !== "") {
    const decoder = DECODERS[encoding]?.();
    if (!decoder) throw new FetchRefused(`unknown encoding ${encoding}`);
    // Errors reach the loop below through the decoder. Stopping early is an "error" here too, hence the no-op.
    stream = pipeline(res, decoder, () => {}) as unknown as Readable;
  }
  const chunks: Buffer[] = [];
  let size = 0;
  let tail = "";
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    chunks.push(chunk);
    size += chunk.length;
    if (size > maxBytes) {
      if (whenTooBig === "refuse") throw new FetchRefused("too big");
      break;
    }
    if (until) {
      const text = tail + chunk.toString("latin1");
      if (until.test(text)) break;
      tail = text.slice(-16);
    }
  }
  return Buffer.concat(chunks).subarray(0, maxBytes);
}

export async function safeFetch(address: string, options: SafeFetchOptions): Promise<Fetched> {
  let next = address;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const allowed = previewableUrl(next);
    if (!allowed) throw new FetchRefused("not a plain web address");
    const url = new URL(allowed);
    const res = await request(url, options);
    try {
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400 && res.headers.location) {
        const target = new URL(res.headers.location, url);
        // As in browsers, "#section" survives a redirect that doesn't set its own.
        if (!target.hash) target.hash = url.hash;
        next = target.href;
        continue;
      }
      if (status < 200 || status >= 300) throw new FetchRefused(`status ${status}`);
      const contentType = (res.headers["content-type"] ?? "").toLowerCase();
      if (!options.wants(contentType)) throw new FetchRefused(`didn't want ${contentType || "an unnamed type"}`);
      return { url: url.href, contentType, body: await readBody(res, options) };
    } finally {
      res.destroy();
    }
  }
  throw new FetchRefused("too many redirects");
}
