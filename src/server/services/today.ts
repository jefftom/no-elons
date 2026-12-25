/**
 * "Today": what people share that's gone after 24 hours (see lib/today.ts).
 *
 * It's hidden the moment it expires, because every read here asks for what's
 * still up. `sweepToday` then erases the row and the photo. The exceptions are
 * for moderators: something reported stays until they've dealt with it, and
 * something they removed stays for 30 days in case they got it wrong.
 */
import { and, asc, desc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import { mentionsAny } from "@/lib/feed-settings";
import { uuidv7 } from "@/lib/ids";
import { LIMITS } from "@/lib/limits";
import { extractMentions } from "@/lib/text";
import { isPaper, TODAY_MS } from "@/lib/today";
import { altTextSchema, contentWarningSchema, firstError, todayBodySchema } from "@/lib/validation";
import { db, type Executor } from "../db";
import { follows, notifications, todayLikes, todayPosts, users } from "../db/schema";
import { discard } from "../erasure";
import { AppError } from "../errors";
import { storeTodayPhoto, type StoredTodayPhoto } from "../media";
import { mediaUrl, storage } from "../storage";
import { toUserSummary, type TodayItem, type TodayPerson } from "../views";
import { getFeedSettings } from "./feed-settings";
import { notify, unnotify } from "./notify";
import { requireAuthor } from "./posts";
import { hiddenAuthorIds, isBlockedEitherWay } from "./relationships";

type TodayRow = typeof todayPosts.$inferSelect;

const up = () => and(gt(todayPosts.expiresAt, sql`now()`), isNull(todayPosts.removedAt));
/** What this viewer finds when they look: everything that's up, and a notice in place of anything of theirs that moderators removed. */
const shownTo = (viewerId: string) => and(gt(todayPosts.expiresAt, sql`now()`), or(isNull(todayPosts.removedAt), eq(todayPosts.authorId, viewerId)));

function toItem(row: TodayRow, { liked = false, reveal = false } = {}): TodayItem {
  const visible = reveal || !row.removedAt;
  return {
    id: row.id,
    body: visible ? row.body : "",
    contentWarning: visible ? row.contentWarning : null,
    removedFor: row.removedAt ? row.removalRule : null,
    paper: row.paper,
    photo: visible && row.photoKey
      ? { url: mediaUrl(row.photoKey)!, width: row.photoWidth ?? 0, height: row.photoHeight ?? 0, color: row.photoColor ?? "#888888", alt: row.altText }
      : null,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    liked,
  };
}

export type NewToday = { body: string; contentWarning?: string; paper?: string; photo?: Buffer | null; alt?: string };

/** `createdAt` lets the seed script backdate; normal callers omit it. */
export async function addToday(authorId: string, input: NewToday, options: { createdAt?: Date } = {}): Promise<string> {
  const body = todayBodySchema.safeParse(input.body);
  if (!body.success) throw new AppError(firstError(body.error));
  const contentWarning = contentWarningSchema.safeParse(input.contentWarning ?? "");
  if (!contentWarning.success) throw new AppError(firstError(contentWarning.error));
  const alt = altTextSchema.safeParse(input.photo ? (input.alt ?? "") : "");
  if (!alt.success) throw new AppError(`Alt text is ${LIMITS.altTextChars} characters max.`);
  if (!body.data && !input.photo) throw new AppError("Write something or add a photo.");
  await requireAuthor(authorId);

  const createdAt = options.createdAt ?? new Date();
  const id = uuidv7(createdAt.getTime());
  let photo: StoredTodayPhoto | null = null;
  try {
    if (input.photo) photo = await storeTodayPhoto(input.photo);
    await db.transaction(async (tx) => {
      // One at a time for each person, so two at once can't both be the last one allowed.
      await tx.select({ id: users.id }).from(users).where(eq(users.id, authorId)).for("no key update");
      if ((await tx.$count(todayPosts, and(eq(todayPosts.authorId, authorId), up()))) >= LIMITS.todayAtOnce) {
        throw new AppError(`You have ${LIMITS.todayAtOnce} things in Today, which is the most at once. Delete one, or wait for one to go.`);
      }
      await tx.insert(todayPosts).values({
        id,
        authorId,
        body: body.data,
        contentWarning: contentWarning.data,
        paper: isPaper(input.paper) ? input.paper : "coral",
        photoKey: photo?.key,
        photoWidth: photo?.width,
        photoHeight: photo?.height,
        photoColor: photo?.color,
        altText: alt.data,
        createdAt,
        expiresAt: new Date(createdAt.getTime() + TODAY_MS),
      });
      const names = extractMentions(body.data);
      const mentioned = names.length
        ? await tx.select({ id: users.id }).from(users).where(and(inArray(users.username, names), isNull(users.suspendedAt)))
        : [];
      for (const u of mentioned) await notify(tx, { recipientId: u.id, actorId: authorId, type: "today_mention", todayId: id, at: createdAt });
    });
  } catch (err) {
    await discard([photo?.key]);
    throw err;
  }
  return id;
}

/** How many people the row on Home goes back to. */
const MAX_PEOPLE = 100;

export type TodayFeed = {
  /** Whoever shared something last is first. Never by who you'd be likeliest to open. */
  people: TodayPerson[];
  /** There were more people than we show. */
  more: boolean;
};

/** Everything still up from the people someone follows, and from them. Their hidden words apply, as they do in Home. */
export async function todayFeed(viewerId: string): Promise<TodayFeed> {
  const [hidden, settings, newest] = await Promise.all([
    hiddenAuthorIds(viewerId),
    getFeedSettings(viewerId),
    // One look in the index for each person, so it costs the same however much they share.
    db.execute<{ author_id: string }>(sql`
      select people.id as author_id
      from (select ${viewerId}::uuid as id union all select ${follows.followeeId} from ${follows} where ${follows.followerId} = ${viewerId}) people
      cross join lateral (
        select ${todayPosts.id} as id from ${todayPosts}
        where ${and(sql`${todayPosts.authorId} = people.id`, shownTo(viewerId))}
        order by ${todayPosts.id} desc
        limit 1
      ) latest
      order by latest.id desc
      limit ${MAX_PEOPLE + 1}
    `),
  ]);
  const authors = newest.slice(0, MAX_PEOPLE).map((r) => r.author_id).filter((id) => !hidden.has(id));
  const mentionsHidden = mentionsAny(settings.hiddenWords);
  const people = (await loadPeople(authors, viewerId))
    .map((p) => (p.person.id === viewerId ? p : { ...p, items: p.items.filter((i) => !mentionsHidden([i.body, i.contentWarning, i.photo?.alt].filter(Boolean).join("\n"))) }))
    .filter((p) => p.items.length)
    .sort((a, b) => (a.items.at(-1)!.id < b.items.at(-1)!.id ? 1 : -1));
  return { people, more: newest.length > MAX_PEOPLE };
}

/** What one person has up, oldest first, so it reads in the order it happened. Null if they don't, or if it isn't for this viewer. */
export async function todayOf(viewerId: string, username: string): Promise<TodayPerson | null> {
  const [person] = await db.select({ id: users.id }).from(users).where(eq(users.username, username.toLowerCase()));
  if (!person || (await hiddenAuthorIds(viewerId)).has(person.id)) return null;
  return (await loadPeople([person.id], viewerId))[0] ?? null;
}

async function loadPeople(authorIds: string[], viewerId: string): Promise<TodayPerson[]> {
  if (!authorIds.length) return [];
  const rows = await db
    .select({ row: todayPosts, author: users, liked: sql<boolean>`${todayLikes.userId} is not null` })
    .from(todayPosts)
    .innerJoin(users, eq(users.id, todayPosts.authorId))
    .leftJoin(todayLikes, and(eq(todayLikes.todayId, todayPosts.id), eq(todayLikes.userId, viewerId)))
    .where(and(inArray(todayPosts.authorId, authorIds), shownTo(viewerId), isNull(users.suspendedAt)))
    .orderBy(asc(todayPosts.id));
  const people = new Map<string, TodayPerson>();
  for (const { row, author, liked } of rows) {
    const p = people.get(author.id) ?? { person: toUserSummary(author), items: [] };
    p.items.push(toItem(row, { liked }));
    people.set(author.id, p);
  }
  return [...people.values()];
}

/** The newest thing someone has up, for the ring around their picture. */
export async function newestToday(authorId: string): Promise<string | null> {
  const [row] = await db
    .select({ id: todayPosts.id })
    .from(todayPosts)
    .where(and(eq(todayPosts.authorId, authorId), up()))
    .orderBy(desc(todayPosts.id))
    .limit(1);
  return row?.id ?? null;
}

/** One of them, if this viewer can see it. */
async function visibleToday(viewerId: string, id: string, exec: Executor = db): Promise<{ row: TodayRow; author: typeof users.$inferSelect } | null> {
  const [found] = await exec
    .select({ row: todayPosts, author: users })
    .from(todayPosts)
    .innerJoin(users, eq(users.id, todayPosts.authorId))
    .where(and(eq(todayPosts.id, id), up(), isNull(users.suspendedAt)));
  return found && !(await isBlockedEitherWay(viewerId, found.author.id, exec)) ? found : null;
}

export async function getToday(viewerId: string, id: string): Promise<TodayPerson | null> {
  const found = await visibleToday(viewerId, id);
  return found && { person: toUserSummary(found.author), items: [toItem(found.row)] };
}

export async function setTodayLike(viewerId: string, id: string, liked: boolean): Promise<void> {
  await db.transaction(async (tx) => {
    const found = await visibleToday(viewerId, id, tx);
    // Taking a heart back from something that has gone is nothing to complain about: it went too.
    if (!found && !liked) return;
    if (!found) throw new AppError("That has already gone.", "not_found");
    const about = { recipientId: found.author.id, actorId: viewerId, type: "today_like", todayId: id } as const;
    const changed = liked
      ? await tx.insert(todayLikes).values({ todayId: id, userId: viewerId }).onConflictDoNothing().returning()
      : await tx.delete(todayLikes).where(and(eq(todayLikes.todayId, id), eq(todayLikes.userId, viewerId))).returning();
    if (changed.length) await (liked ? notify : unnotify)(tx, about);
  });
}

/** Gone now instead of later. If someone reported it, moderators can still see it until they've dealt with that. */
export async function deleteToday(viewerId: string, id: string): Promise<void> {
  const gone = await db
    .update(todayPosts)
    .set({ expiresAt: sql`now()` })
    .where(and(eq(todayPosts.id, id), eq(todayPosts.authorId, viewerId), up()))
    .returning({ id: todayPosts.id });
  if (!gone.length) throw new AppError("That has already gone.", "not_found");
  await db.delete(notifications).where(eq(notifications.todayId, id));
  await erase(sql`t.id = ${id}`);
}

/** How many to erase in one go, since the rows stay locked while their photos are deleted. */
const BATCH = 100;

/**
 * Erases up to a batch of what `which` allows (written against `today_posts t`),
 * unless a moderator still needs it. The photo goes first: if that fails, the
 * row is still there to try again. `last` is where to carry on from, if there may be more.
 */
async function erase(which: ReturnType<typeof sql>): Promise<{ erased: number; last: string | null }> {
  return db.transaction(async (tx) => {
    const rows = await tx.execute<{ id: string; photo_key: string | null }>(sql`
      select t.id, t.photo_key from today_posts t
      where ${which}
        and (t.removed_at is null or t.removed_at < now() - interval '30 days')
        and not exists (select 1 from reports r where r.today_id = t.id and r.status = 'open')
      order by t.id
      limit ${BATCH}
      for update of t skip locked
    `);
    const erased: string[] = [];
    for (const { id, photo_key } of rows) {
      try {
        if (photo_key) await storage.delete(photo_key);
        erased.push(id);
      } catch (err) {
        console.error(`[today] couldn't delete the photo ${photo_key}:`, (err as Error).message);
      }
    }
    if (erased.length) await tx.delete(todayPosts).where(inArray(todayPosts.id, erased));
    return { erased: erased.length, last: rows.length === BATCH ? rows[BATCH - 1].id : null };
  });
}

/**
 * Erase what has expired. It waits an hour after that, so a report sent just as
 * something disappeared still reaches the moderators with the thing itself.
 */
export async function sweepToday(): Promise<number> {
  let total = 0;
  let after: string | null = "00000000-0000-0000-0000-000000000000";
  while (after) {
    // Carrying on by id means one that won't delete can't hold up the rest.
    const { erased, last } = await erase(sql`t.expires_at < now() - interval '1 hour' and t.id > ${after}::uuid`);
    total += erased;
    after = last;
  }
  return total;
}

/** When a photo stops being this viewer's to see, or null if it already isn't. */
export async function photoExpiry(viewerId: string, key: string): Promise<Date | null> {
  const [row] = await db.select({ id: todayPosts.id, expiresAt: todayPosts.expiresAt }).from(todayPosts).where(eq(todayPosts.photoKey, key)).limit(1);
  return row && (await visibleToday(viewerId, row.id)) ? row.expiresAt : null;
}

export type ModeratedToday = { item: TodayItem; author: { id: string; username: string }; state: "up" | "gone" | "removed" };

/** For moderators, who see it whatever has happened to it. */
export async function todayForModerators(ids: string[]): Promise<Map<string, ModeratedToday>> {
  if (!ids.length) return new Map();
  const rows = await db
    .select({ row: todayPosts, author: { id: users.id, username: users.username }, gone: sql<boolean>`${todayPosts.expiresAt} <= now()` })
    .from(todayPosts)
    .innerJoin(users, eq(users.id, todayPosts.authorId))
    .where(inArray(todayPosts.id, ids));
  return new Map(
    rows.map(({ row, author, gone }) => [row.id, { item: toItem(row, { reveal: true }), author, state: row.removedAt ? "removed" : gone ? "gone" : "up" }]),
  );
}

export type TodayNews = { id: string; username: string; body: string; photo: boolean };

/** What notifications say about the ones that are still up. */
export async function todayNews(ids: string[]): Promise<Map<string, TodayNews>> {
  if (!ids.length) return new Map();
  const rows = await db
    .select({ row: todayPosts, username: users.username })
    .from(todayPosts)
    .innerJoin(users, eq(users.id, todayPosts.authorId))
    .where(and(inArray(todayPosts.id, ids), up(), isNull(users.suspendedAt)));
  return new Map(rows.map(({ row, username }) => [row.id, { id: row.id, username, body: row.contentWarning ? "" : row.body, photo: !!row.photoKey }]));
}
