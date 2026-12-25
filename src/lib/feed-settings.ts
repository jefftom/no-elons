/**
 * "Your feed, your rules." What a member can change about their own Home.
 *
 * Every control decides what gets in. None of them changes the order: Home is
 * always newest first (see the Charter). `describeFeed` puts the current rules
 * into words, so nobody has to guess why they see what they see.
 */
import { MAX_TAG_CHARS } from "./limits";
import { tokenize } from "./text";

/** How much of one person to show: everything, everything but reposts, or their first post each day (UTC). */
export const AMOUNTS = ["all", "no_reposts", "daily"] as const;
export type Amount = (typeof AMOUNTS)[number];

export const AMOUNT_LABEL: Record<Amount, string> = {
  all: "Everything",
  no_reposts: "No reposts",
  daily: "One post a day",
};

/** Kinds of post. A post with photos or a video counts as that, even if it also has a link. */
export const KINDS = ["text", "photos", "videos", "links"] as const;
export type Kind = (typeof KINDS)[number];

export type FeedSettings = Record<Kind | "today" | "reposts" | "replies", boolean> & { hiddenWords: string[]; topics: string[] };

export const PLAIN_FEED: FeedSettings = { today: true, reposts: true, replies: true, text: true, photos: true, videos: true, links: true, hiddenWords: [], topics: [] };

export const MAX_TOPICS = 50;
export const MAX_HIDDEN_WORDS = 100;
export const HIDDEN_WORD_CHARS = 50;

/** Why a post is in Home. */
export type Why = { kind: "follow" } | { kind: "repost" } | { kind: "topic"; tag: string } | { kind: "club" };

/** "#Birding" or "birding" → "birding". Null if it couldn't be a hashtag. */
export function parseTopic(input: string): string | null {
  const text = `#${input.trim().replace(/^#/, "")}`;
  const [token, ...rest] = tokenize(text);
  return token?.type === "hashtag" && !rest.length && token.tag.length <= MAX_TAG_CHARS ? token.tag : null;
}

/** One word or phrase per line (or separated by commas), tidied and without repeats. */
export function parseHiddenWords(input: string): string[] {
  const words = input.split(/[\n,]/).map((w) => fold(w).replace(/\s+/g, " ").trim().replace(/^#(?=.)/, ""));
  return [...new Set(words.filter(Boolean))];
}

/** Same letters, whatever the case or the way they were typed. */
const fold = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[‘’ʼ]/g, "'");

const WORD = "[\\p{L}\\p{M}\\p{N}_]";
/** Scripts written without spaces between words, where "whole word" means nothing. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

/** A test for "does this text mention any of these?" Whole words only: hiding "cat" leaves "cats" and "education" alone. */
export function mentionsAny(words: string[]): (text: string) => boolean {
  if (!words.length) return () => false;
  const pattern = words
    .map((w) => {
      const escaped = w.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&").replace(/ /g, "\\s+");
      if (UNSPACED.test(w)) return escaped;
      // Only guard an end that is a letter or number: "c++" and "🕷️" have nothing to run into.
      const before = new RegExp(`^${WORD}`, "u").test(w) ? `(?<!${WORD})` : "";
      const after = new RegExp(`${WORD}$`, "u").test(w) ? `(?!${WORD})` : "";
      return before + escaped + after;
    })
    .join("|");
  const re = new RegExp(pattern, "u");
  return (text) => re.test(fold(text));
}

const list = (items: string[], word: "and" | "or" = "and") =>
  items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} ${word} ${items.at(-1)}`;

/** The first few, then how many more. */
const some = (items: string[], word: "and" | "or" = "and") => list(items.length > 4 ? [...items.slice(0, 3), `${items.length - 3} more`] : items, word);

export type LimitedPerson = { username: string; amount: Amount };

/** `clubs` are the names of the clubs whose posts they let in. */
export const isPlainFeed = (s: FeedSettings, people: LimitedPerson[], clubs: string[]) =>
  s.today && s.reposts && s.replies && KINDS.every((k) => s[k]) && !s.hiddenWords.length && !s.topics.length && !people.length && !clubs.length;

/** The rules behind someone's Home right now, one plain sentence each. */
export function describeFeed(s: FeedSettings, people: LimitedPerson[], clubs: string[]): string[] {
  const extra = [
    ...(clubs.length ? [`what’s posted in ${some(clubs)}`] : []),
    ...(s.topics.length ? [`anything tagged ${some(s.topics.map((t) => `#${t}`), "or")}`] : []),
  ];
  const out = [`Posts from people you follow, ${extra.length ? `plus ${extra.join(", and ")}` : "and nothing else"}.`];
  out.push(s.today ? "A row at the top for what they put in Today, which is gone after 24 hours." : "No row for Today.");
  const left = [
    ...(s.reposts ? [] : ["reposts"]),
    ...(s.replies ? [] : ["replies"]),
    ...(s.text ? [] : ["posts that are only text"]),
    ...(s.photos ? [] : ["photos"]),
    ...(s.videos ? [] : ["videos"]),
    ...(s.links ? [] : ["posts with a link"]),
  ];
  if (left.length) out.push(`No ${list(left, "or")}.`);
  const daily = people.filter((p) => p.amount === "daily").map((p) => `@${p.username}`);
  const quiet = people.filter((p) => p.amount === "no_reposts").map((p) => `@${p.username}`);
  if (daily.length) out.push(`One post a day from ${some(daily)}.`);
  if (quiet.length) out.push(`No reposts from ${some(quiet, "or")}.`);
  if (s.hiddenWords.length) out.push(`Nothing that mentions ${some(s.hiddenWords.map((w) => `“${w}”`), "or")}.`);
  out.push("Newest first. Nobody can pay to be in it, and nobody else can change it.");
  return out;
}
