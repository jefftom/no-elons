import { brotliCompressSync, gzipSync } from "node:zlib";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { firstLink, previewableUrl } from "@/lib/links";
import { INTERNET, isPublicAddress, safeFetch, type SafeFetchOptions } from "@/server/safe-fetch";
import { startWeb } from "./web";

describe("which links qualify", () => {
  it.each([
    ["https://example.com", "https://example.com/"],
    ["HTTP://Example.COM/a?b=c#d", "http://example.com/a?b=c#d"],
    ["https://example.com:443/x", "https://example.com/x"],
    ["https://bücher.example/", "https://xn--bcher-kva.example/"],
  ])("accepts %s", (raw, normalised) => expect(previewableUrl(raw)).toBe(normalised));

  it.each([
    "ftp://example.com/",
    "file:///etc/passwd",
    "javascript:alert(1)",
    "https://user:pass@example.com/",
    "https://example.com:8080/",
    "http://example.com:443/",
    "http://localhost/",
    "http://localhost./",
    "http://127.0.0.1/",
    "http://2130706433/", // 127.0.0.1 as one number
    "http://0x7f.1/",
    "http://0177.0.0.1/",
    "http://8.8.8.8/",
    "http://[::1]/",
    "http://[::ffff:127.0.0.1]/",
    "https://intranet/",
    "not a url",
    `https://example.com/${"a".repeat(2100)}`,
  ])("refuses %s", (raw) => expect(previewableUrl(raw)).toBeNull());

  it("picks the first link that can have a card", () => {
    expect(firstLink("see http://localhost:3000/x then https://a.example/1, and https://b.example/2")).toBe("https://a.example/1");
    expect(firstLink("no links, just example.com and @maya")).toBeNull();
  });
});

describe("isPublicAddress", () => {
  it.each(["1.1.1.1", "8.8.8.8", "93.184.215.14", "172.15.255.255", "172.32.0.1", "100.63.255.255", "2606:4700:4700::1111", "2a00:1450:4001::1"])(
    "allows %s",
    (ip) => expect(isPublicAddress(ip)).toBe(true),
  );
  it.each([
    "0.0.0.0",
    "10.1.2.3",
    "100.64.0.1",
    "100.100.100.200",
    "127.0.0.1",
    "127.255.255.254",
    "168.63.129.16",
    "169.254.169.254",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "198.18.0.1",
    "224.0.0.1",
    "255.255.255.255",
    "::",
    "::1",
    "::ffff:10.0.0.1",
    "::ffff:8.8.8.8",
    "64:ff9b::a00:1",
    "2001::1",
    "2002:a00:1::",
    "2001:db8::1",
    "fc00::1",
    "fd00:ec2::254",
    "fe80::1",
    "fe80::1%eth0",
    "ff02::1",
    "localhost",
    "",
  ])("refuses %s", (ip) => expect(isPublicAddress(ip)).toBe(false));
});

describe("safeFetch", () => {
  let web: Awaited<ReturnType<typeof startWeb>>;
  beforeAll(async () => {
    web = await startWeb();
  });
  beforeEach(() => web.clear());
  afterAll(() => web.stop());

  const get = (url: string, options: Partial<SafeFetchOptions> = {}) =>
    safeFetch(url, {
      signal: AbortSignal.timeout(2_000),
      accept: "text/html",
      wants: (type) => type.startsWith("text/html"),
      maxBytes: 100_000,
      whenTooBig: "truncate",
      network: web.network,
      ...options,
    });

  it("fetches a page without cookies or a referrer, and says who's asking", async () => {
    let headers: NodeJS.Dict<string | string[]> = {};
    web.on("site.example/", (req, res) => {
      headers = req.headers;
      res.writeHead(200, { "Content-Type": "text/html" }).end("<p>hi");
    });
    const page = await get("http://site.example/");
    expect(page.body.toString()).toBe("<p>hi");
    expect(headers["user-agent"]).toContain("NoElonsBot");
    expect(headers.cookie).toBeUndefined();
    expect(headers.referer).toBeUndefined();
  });

  it("never connects to a name that points inside", async () => {
    web.html("rebind.example/", "secret");
    for (const address of ["127.0.0.1", "10.0.0.5", "169.254.169.254", "::1"]) {
      const resolve = async () => [{ address, family: address.includes(":") ? 6 : 4 }];
      await expect(get("http://rebind.example/", { network: { ...web.network, resolve, allows: INTERNET.allows } })).rejects.toThrow(/public internet/);
    }
    // One good answer doesn't excuse a bad one.
    const mixed = async () => [{ address: "1.1.1.1", family: 4 }, { address: "127.0.0.1", family: 4 }];
    await expect(get("http://rebind.example/", { network: { ...web.network, resolve: mixed, allows: INTERNET.allows } })).rejects.toThrow(/public internet/);
    expect(web.hits).toEqual([]);
  });

  it("looks a name up once, so its answer can't change after the check", async () => {
    web.html("flip.example/", "fine");
    let lookups = 0;
    const resolve = async () => {
      lookups++;
      return [{ address: "127.0.0.1", family: 4 }];
    };
    await get("http://flip.example/", { network: { ...web.network, resolve } });
    expect(lookups).toBe(1);
  });

  it("follows redirects and keeps the #section", async () => {
    web.redirect("short.example/x", "http://site.example/long");
    web.redirect("site.example/long", "/longer");
    web.html("site.example/longer", "there");
    expect((await get("http://short.example/x#part-2")).url).toBe("http://site.example/longer#part-2");
  });

  it("applies every rule again after a redirect", async () => {
    for (const to of ["http://127.0.0.1/admin", "http://localhost/", "http://site.example:6379/", "file:///etc/passwd", "http://u:p@site.example/"]) {
      web.redirect("site.example/", to);
      await expect(get("http://site.example/")).rejects.toThrow(/plain web address/);
    }
    web.redirect("site.example/", "http://inside.example/");
    web.html("inside.example/", "secret");
    const resolve = async (host: string) => [{ address: host === "inside.example" ? "10.0.0.1" : "127.0.0.1", family: 4 }];
    const allows = (address: string) => address !== "10.0.0.1";
    await expect(get("http://site.example/", { network: { ...web.network, resolve, allows } })).rejects.toThrow(/public internet/);
    expect(web.hits).not.toContain("inside.example/");
  });

  it("gives up on redirect loops, errors and the wrong kind of file", async () => {
    web.redirect("loop.example/", "http://loop.example/");
    await expect(get("http://loop.example/")).rejects.toThrow(/redirects/);
    await expect(get("http://nowhere.example/")).rejects.toThrow(/404/);
    web.on("pdf.example/", (_req, res) => res.writeHead(200, { "Content-Type": "application/pdf" }).end("%PDF"));
    await expect(get("http://pdf.example/")).rejects.toThrow(/pdf/);
  });

  it("limits what comes out of compression, not what goes in", async () => {
    const bomb = gzipSync(Buffer.alloc(50_000_000, "a"));
    expect(bomb.length).toBeLessThan(100_000);
    web.on("bomb.example/", (_req, res) => res.writeHead(200, { "Content-Type": "text/html", "Content-Encoding": "gzip" }).end(bomb));
    expect((await get("http://bomb.example/")).body.length).toBe(100_000);
    await expect(get("http://bomb.example/", { whenTooBig: "refuse" })).rejects.toThrow(/too big/);

    web.on("br.example/", (_req, res) => res.writeHead(200, { "Content-Type": "text/html", "Content-Encoding": "br" }).end(brotliCompressSync("squeezed")));
    expect((await get("http://br.example/")).body.toString()).toBe("squeezed");
  });

  it("stops reading once it has what it came for", async () => {
    web.on("endless.example/", (_req, res) => {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.write("<head><title>x</title></he");
      setTimeout(() => res.write("ad><body>"), 20); // and never ends
    });
    const page = await get("http://endless.example/", { until: /<\/head>/i });
    expect(page.body.toString()).toBe("<head><title>x</title></head><body>");
  });

  it("holds slow sites to the deadline at every stage", async () => {
    const signal = () => AbortSignal.timeout(150);
    web.on("silent.example/", () => {});
    web.on("drip.example/", (_req, res) => {
      res.writeHead(200, { "Content-Type": "text/html" });
      const timer = setInterval(() => res.write("."), 20);
      res.on("close", () => clearInterval(timer));
    });
    const started = Date.now();
    await expect(get("http://silent.example/", { signal: signal() })).rejects.toThrow();
    await expect(get("http://drip.example/", { signal: signal() })).rejects.toThrow();
    const stuck = { ...web.network, resolve: () => new Promise<never>(() => {}) };
    await expect(get("http://dns.example/", { signal: signal(), network: stuck })).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(1_500);
  });
});
