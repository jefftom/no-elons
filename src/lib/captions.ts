/**
 * Captions: what's said in a video, line by line. Kept as plain data, and turned
 * into WebVTT (the web's caption format) only where a player needs it.
 */
import { LIMITS } from "./limits";

/** Times are in milliseconds from the start. */
export type Caption = { from: number; to: number; text: string };

/** How long a line stays up if nothing follows it: long enough to read, never less than two seconds. */
const readingTime = (text: string) => Math.min(6000, Math.max(2000, text.length * 70));

const TIME = String.raw`(?:(\d{1,2}):)?(\d{1,2}):(\d{2})[.,](\d{1,3})`;
const TIMING = new RegExp(`^${TIME}\\s*-->\\s*${TIME}`);
const ms = (h: string | undefined, m: string, s: string, f: string) => (Number(h ?? 0) * 3600 + Number(m) * 60 + Number(s)) * 1000 + Number(f.padEnd(3, "0"));

/** Reads an .srt or .vtt file. An empty list if there's nothing in it we can use. */
export function parseCaptions(file: string): Caption[] {
  const out: Caption[] = [];
  for (const block of file.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split(/\n{2,}/)) {
    const lines = block.split("\n");
    const at = lines.findIndex((l) => TIMING.test(l.trim()));
    if (at < 0) continue;
    const [, h1, m1, s1, f1, h2, m2, s2, f2] = lines[at].trim().match(TIMING)!;
    const text = lines.slice(at + 1).join(" ").replace(/<[^>]*>|\{\\[^}]*\}/g, "").trim();
    out.push({ from: ms(h1, m1, s1, f1), to: ms(h2, m2, s2, f2), text });
  }
  return out;
}

/** A line in the composer. One that was typed has no end yet; one from a file has. */
export type CaptionLine = Omit<Caption, "to"> & { to?: number };

/** Gives every line an end: until the next one, or as long as it takes to read. */
export function timeCaptions(lines: CaptionLine[]): Caption[] {
  const sorted = lines.filter((l) => l.text.trim()).sort((a, b) => a.from - b.from);
  return sorted.map((l, i) => ({ from: l.from, text: l.text, to: l.to ?? Math.min(l.from + readingTime(l.text), sorted[i + 1]?.from ?? Infinity) }));
}

/** What a browser sent us, made safe to keep: in order, inside the video, and no longer than we allow. */
export function tidyCaptions(input: unknown, videoMs: number): Caption[] {
  if (!Array.isArray(input)) return [];
  const out: Caption[] = [];
  for (const c of input) {
    if (!c || typeof c !== "object") continue;
    const { from, to, text } = c as Record<string, unknown>;
    if (typeof from !== "number" || typeof to !== "number" || typeof text !== "string") continue;
    // eslint-disable-next-line no-control-regex
    const words = text.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
    const start = Math.max(0, Math.round(from));
    const end = Math.min(videoMs, Math.round(to));
    if (words && end > start) out.push({ from: start, to: end, text: words.slice(0, LIMITS.captionChars) });
  }
  return out.sort((a, b) => a.from - b.from).slice(0, LIMITS.captionLines);
}

const stamp = (t: number) => {
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${pad(Math.floor(t / 3_600_000))}:${pad(Math.floor(t / 60_000) % 60)}:${pad(Math.floor(t / 1000) % 60)}.${pad(t % 1000, 3)}`;
};

/** As a player reads them. `<` and `&` mean something in WebVTT, so they can't go in as they are. */
export function toVtt(captions: Caption[]): string {
  const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return `WEBVTT\n\n${captions.map((c) => `${stamp(c.from)} --> ${stamp(c.to)}\n${escape(c.text)}\n`).join("\n")}`;
}

/** "0:07", "1:00". Rounded down, like every player's clock. */
export const clock = (t: number) => `${Math.floor(t / 60_000)}:${String(Math.floor(t / 1000) % 60).padStart(2, "0")}`;
