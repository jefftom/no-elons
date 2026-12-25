/** What each member wants in their own Home. The rules themselves are in lib/feed-settings.ts; `homeFeed` applies them. */
import { and, asc, eq, ne, sql } from "drizzle-orm";
import {
  AMOUNTS,
  HIDDEN_WORD_CHARS,
  KINDS,
  MAX_HIDDEN_WORDS,
  MAX_TOPICS,
  PLAIN_FEED,
  parseHiddenWords,
  parseTopic,
  type Amount,
  type FeedSettings,
} from "@/lib/feed-settings";
import { charCount } from "@/lib/text";
import { db } from "../db";
import { clubMembers, feedSettings, follows, topicFollows, users } from "../db/schema";
import { AppError } from "../errors";
import { toPickedSummary, type UserSummary } from "../views";

export async function getFeedSettings(userId: string): Promise<FeedSettings> {
  const [[row], topics] = await Promise.all([
    db.select().from(feedSettings).where(eq(feedSettings.userId, userId)),
    db.select({ tag: topicFollows.tag }).from(topicFollows).where(eq(topicFollows.userId, userId)).orderBy(asc(topicFollows.tag)),
  ]);
  const { today, reposts, replies, text, photos, videos, links, hiddenWords } = row ?? PLAIN_FEED;
  return { today, reposts, replies, text, photos, videos, links, hiddenWords, topics: topics.map((t) => t.tag) };
}

/** The people someone sees less of, by id. Everyone else they follow is "all". */
export async function getAmounts(userId: string): Promise<Map<string, Amount>> {
  const rows = await db
    .select({ id: follows.followeeId, amount: follows.amount })
    .from(follows)
    .where(and(eq(follows.followerId, userId), ne(follows.amount, "all")));
  return new Map(rows.map((r) => [r.id, r.amount]));
}

export type LimitedUser = UserSummary & { amount: Amount };

export async function limitedPeople(userId: string): Promise<LimitedUser[]> {
  const rows = await db
    .select({ user: users, amount: follows.amount })
    .from(follows)
    .innerJoin(users, eq(users.id, follows.followeeId))
    .where(and(eq(follows.followerId, userId), ne(follows.amount, "all")))
    .orderBy(asc(users.username));
  return rows.map((r) => ({ ...toPickedSummary(r.user), amount: r.amount }));
}

export type FeedChoices = Omit<FeedSettings, "hiddenWords" | "topics"> & {
  /** As typed: one per line, or separated by commas. */
  hiddenWords: string;
};

export async function saveFeedSettings(userId: string, choices: FeedChoices): Promise<void> {
  const { today, reposts, replies, text, photos, videos, links } = choices;
  if (!KINDS.some((k) => choices[k])) throw new AppError("Keep at least one kind of post on, or Home will be empty.");
  const hiddenWords = parseHiddenWords(choices.hiddenWords);
  if (hiddenWords.length > MAX_HIDDEN_WORDS) throw new AppError(`You can hide up to ${MAX_HIDDEN_WORDS} words or phrases.`);
  if (hiddenWords.some((w) => charCount(w) > HIDDEN_WORD_CHARS)) throw new AppError(`Hidden words and phrases can be up to ${HIDDEN_WORD_CHARS} characters each.`);
  const row = { today, reposts, replies, text, photos, videos, links, hiddenWords };
  await db.insert(feedSettings).values({ userId, ...row }).onConflictDoUpdate({ target: feedSettings.userId, set: row });
}

/** Follow a hashtag: posts with it join Home. Returns the tag as we store it. */
export async function followTopic(userId: string, input: string): Promise<string> {
  const tag = parseTopic(input);
  if (!tag) throw new AppError("Topics are hashtags: letters, numbers and underscores, with at least one letter.");
  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(topicFollows)
    .where(and(eq(topicFollows.userId, userId), ne(topicFollows.tag, tag)));
  if (count >= MAX_TOPICS) throw new AppError(`You can follow up to ${MAX_TOPICS} topics.`);
  await db.insert(topicFollows).values({ userId, tag }).onConflictDoNothing();
  return tag;
}

export async function unfollowTopic(userId: string, tag: string): Promise<void> {
  await db.delete(topicFollows).where(and(eq(topicFollows.userId, userId), eq(topicFollows.tag, tag.toLowerCase())));
}

export async function followsTopic(userId: string, tag: string): Promise<boolean> {
  const [row] = await db
    .select({ tag: topicFollows.tag })
    .from(topicFollows)
    .where(and(eq(topicFollows.userId, userId), eq(topicFollows.tag, tag.toLowerCase())));
  return !!row;
}

/** See more or less of someone you follow. They aren't told. */
export async function setAmount(viewerId: string, targetId: string, amount: Amount): Promise<void> {
  if (!AMOUNTS.includes(amount)) throw new AppError("Pick how much you want to see.");
  const changed = await db
    .update(follows)
    .set({ amount })
    .where(and(eq(follows.followerId, viewerId), eq(follows.followeeId, targetId)))
    .returning({ id: follows.id });
  if (!changed.length) throw new AppError("Follow them first, then choose how much to see.");
}

/** Back to the plain Home: everything from the people you follow, and nothing else. They keep their follows and their clubs. */
export async function resetFeed(userId: string): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.delete(feedSettings).where(eq(feedSettings.userId, userId));
    await tx.delete(topicFollows).where(eq(topicFollows.userId, userId));
    await tx.update(clubMembers).set({ inHome: false }).where(eq(clubMembers.userId, userId));
    await tx.update(follows).set({ amount: "all" }).where(and(eq(follows.followerId, userId), ne(follows.amount, "all")));
  });
}
