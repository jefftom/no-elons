import { describe, expect, it } from "vitest";
import { clock, parseCaptions, tidyCaptions, timeCaptions, toVtt } from "@/lib/captions";
import { LIMITS } from "@/lib/limits";

describe("captions", () => {
  it("reads .srt files, Windows line ends and all", () => {
    const srt = "\uFEFF1\r\n00:00:01,000 --> 00:00:02,500\r\n<i>Hello</i>\r\nthere\r\n\r\n2\r\n00:01:03,5 --> 00:01:04,000\r\n{\\an8}Up here\r\n";
    expect(parseCaptions(srt)).toEqual([
      { from: 1000, to: 2500, text: "Hello there" },
      { from: 63_500, to: 64_000, text: "Up here" },
    ]);
  });

  it("reads .vtt files, with settings, names, notes and short times", () => {
    const vtt = "WEBVTT - my file\n\nNOTE not this\n\nSTYLE\n::cue { color: red }\n\nintro\n00:01.000 --> 00:02.000 align:start line:0\n<v Ada>1 < 2</v>\n\n01:00:00.000 --> 01:00:01.000\nLate";
    expect(parseCaptions(vtt).map((c) => [c.from, c.to])).toEqual([
      [1000, 2000],
      [3_600_000, 3_601_000],
    ]);
  });

  it("finds nothing in files that aren't captions", () => {
    for (const text of ["", "hello", "\u0000\u0001", "1\n2\n3\n\n--> -->", "{\"a\":1}"]) expect(parseCaptions(text)).toEqual([]);
  });

  it("keeps a typed line up until the next one, or as long as it takes to read", () => {
    const timed = timeCaptions([{ from: 3000, text: "second" }, { from: 0, text: "a".repeat(80) }, { from: 5000, text: "  " }, { from: 9000, to: 9100, text: "from a file" }]);
    expect(timed.map((c) => [c.from, c.to])).toEqual([[0, 3000], [3000, 5000], [9000, 9100]]);
  });

  it("only keeps what fits in the video, whatever a browser sends", () => {
    const line = (from: unknown, to: unknown, text: unknown) => ({ from, to, text });
    expect(tidyCaptions([line(2000, 9000, " two\n lines "), line(-50, 1000, "first"), line(6000, 7000, "after the end"), line(3, 2, "backwards"), line("1", 2, "x"), line(0, 1, 5), line(NaN, 5, "x"), line(0, 100, " \n "), null, 4], 5000)).toEqual([
      { from: 0, to: 1000, text: "first" },
      { from: 2000, to: 5000, text: "two lines" },
    ]);
    for (const nonsense of [null, "x", {}, 5]) expect(tidyCaptions(nonsense, 5000)).toEqual([]);
    const many = tidyCaptions(Array.from({ length: 500 }, (_, i) => line(i, i + 5, "y".repeat(500))), 60_000);
    expect(many).toHaveLength(LIMITS.captionLines);
    expect(many[0].text).toHaveLength(LIMITS.captionChars);
  });

  it("writes a file players can read, and nothing in a line can break out of it", () => {
    expect(toVtt([{ from: 61_005, to: 3_600_000, text: "a --> b <c> & d" }])).toBe("WEBVTT\n\n00:01:01.005 --> 01:00:00.000\na --&gt; b &lt;c&gt; &amp; d\n");
    expect([0, 7999, 60_000, 60_499].map(clock)).toEqual(["0:00", "0:07", "1:00", "1:00"]);
  });
});
