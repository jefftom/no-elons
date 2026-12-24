import { describe, expect, it } from "vitest";
import { decodeHtml, parsePage } from "@/server/page-card";

const parse = (html: string) => parsePage(html, "https://news.example/a/story");

describe("parsePage", () => {
  it("prefers Open Graph, then Twitter, then plain HTML", () => {
    expect(
      parse(`<head><title>Plain</title><meta name="description" content="plain d">
        <meta name="twitter:title" content="Tw"><meta property="og:title" content="OG &amp; friends&rsquo;">
        <meta property="og:image" content="/img/a.png?x=1&amp;y=2"></head>`),
    ).toEqual({ title: "OG & friends’", description: "plain d", image: "https://news.example/img/a.png?x=1&y=2" });
    expect(parse(`<title>\n  Plain\n  title </title>`)).toEqual({ title: "Plain title", description: "", image: null });
  });

  it("copes with real-world mess", () => {
    expect(parse(`<META CONTENT='Caps' PROPERTY='OG:TITLE'>`)?.title).toBe("Caps");
    expect(parse(`<meta name="og:title" content="name, not property">`)?.title).toBe("name, not property");
    expect(parse(`<!-- <meta property="og:title" content="commented out"> --><title>Real</title>`)?.title).toBe("Real");
    expect(parse(`<script>var x = '<meta property="og:title" content="in a script">'</script><title>Real</title>`)?.title).toBe("Real");
    expect(parse(`<svg><title>icon</title></svg><title>Page</title>`)?.title).toBe("Page");
    expect(parse(`<meta property="og:title" content="  "><title>Fallback</title>`)?.title).toBe("Fallback");
    expect(parse(`<title>Cut off mid-ta`)?.title).toBe("Cut off mid-ta");
  });

  it("has nothing to show without a title", () => {
    expect(parse(`<meta property="og:image" content="/x.png">`)).toBeNull();
    expect(parse("")).toBeNull();
  });

  it("removes characters that disguise text, and trims long text without splitting emoji", () => {
    expect(parse(`<title>pay\u202Egnp.exe\u0000 now\u200B</title>`)?.title).not.toMatch(/[\u202E\u0000\u200B]/);
    const long = parse(`<title>${"👋".repeat(300)}</title>`)!.title;
    expect([...long]).toHaveLength(200);
    expect(long.endsWith("👋…")).toBe(true);
    // Joiners inside emoji and Persian words are not a disguise.
    expect(parse("<title>👩‍🚀 می‌خواهم</title>")?.title).toBe("👩‍🚀 می‌خواهم");
  });

  it("keeps markup as text", () => {
    expect(parse(`<meta property="og:title" content="<img src=x onerror=alert(1)>">`)?.title).toBe("<img src=x onerror=alert(1)>");
  });
});

describe("decodeHtml", () => {
  it("believes the header, then the page, then assumes UTF-8", () => {
    const latin = Buffer.from("<title>caf\xe9</title>", "latin1");
    expect(decodeHtml(latin, "text/html; charset=ISO-8859-1")).toContain("café");
    expect(decodeHtml(Buffer.concat([Buffer.from('<meta charset="windows-1252">'), latin]), "text/html")).toContain("café");
    expect(decodeHtml(Buffer.from("café"), "text/html")).toBe("café");
    expect(decodeHtml(Buffer.from("café"), "text/html; charset=made-up")).toBe("café");
  });
});
