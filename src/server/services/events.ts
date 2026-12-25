/**
 * Events in clubs. An event is a club post with a time and a place, so making,
 * changing and deleting one is `createPost`, `editPost` and `deletePost`. This
 * is the rest: who's going, calling one off, and what's coming up.
 *
 * Anyone can read an event and see how many are going. Who they are is for the
 * club's members, because it says where someone will be. Lists of events run in
 * the order they happen, the one place here where newest first makes no sense.
 */
import { and, asc, desc, eq, exists, gt, isNull, lte, notExists, notInArray, sql, type SQL } from "drizzle-orm";
import { db } from "../db";
import { blocks, clubMembers, clubs, eventGuests, events, posts, users } from "../db/schema";
import { AppError } from "../errors";
import { toUserSummary, type EventPost, type PostView, type UserSummary } from "../views";
import { dropGuests, tellGuests } from "./event-rows";
import { hydratePosts } from "./hydration";
import { loadInteractionTarget } from "./posts";
import { hiddenAuthorIds } from "./relationships";

/** Say you're going, or that you aren't any more. */
export async function setGoing(viewerId: string, postId: string, going: boolean): Promise<void> {
  await db.transaction(async (tx) => {
    if (!going) return dropGuests(tx, sql`g.post_id = ${postId} and g.user_id = ${viewerId} and e.over_at > now()`);
    const post = await loadInteractionTarget(postId, viewerId, tx);
    const [event] = await tx.select().from(events).where(eq(events.postId, post.id));
    if (!event) throw new AppError("That isn't an event.", "not_found");
    if (event.cancelledAt) throw new AppError("This event was cancelled.");
    if (event.overAt <= new Date()) throw new AppError("This event is over.");
    if (post.takenOutAt) throw new AppError("The club's mods took this event out.", "forbidden");
    // Held until we're done, so leaving the club at the same moment can't leave you on the list.
    const [member] = await tx
      .select({ removedAt: clubs.removedAt })
      .from(clubMembers)
      .innerJoin(clubs, eq(clubs.id, clubMembers.clubId))
      .where(and(eq(clubMembers.clubId, event.clubId), eq(clubMembers.userId, viewerId)))
      .for("key share", { of: clubMembers });
    if (!member || member.removedAt) throw new AppError("Join the club to say you're going.", "forbidden");
    const added = await tx.insert(eventGuests).values({ postId: post.id, userId: viewerId }).onConflictDoNothing().returning();
    if (added.length) await tx.update(events).set({ goingCount: sql`${events.goingCount} + 1` }).where(eq(events.postId, post.id));
  });
}

/** Call it off. It stays up, marked as cancelled, and everyone who was going is told. */
export async function cancelEvent(viewerId: string, postId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const [post] = await tx.select().from(posts).where(eq(posts.id, postId));
    if (!post || post.deletedAt || post.authorId !== viewerId) throw new AppError("Only whoever made an event can cancel it.", "forbidden");
    const done = await tx
      .update(events)
      .set({ cancelledAt: new Date(), revision: sql`${events.revision} + 1` })
      .where(and(eq(events.postId, postId), isNull(events.cancelledAt), gt(events.overAt, new Date())))
      .returning({ id: events.postId });
    if (!done.length) throw new AppError("This event is already over or cancelled.");
    await tellGuests(tx, { postId, actorId: viewerId, type: "event_cancel" });
  });
}

const isEvent = (post: PostView | undefined): post is EventPost => post?.state === "ok" && !!post.event;

/** Load events for showing, in the order given, leaving out any this person can't see. */
async function load(rows: { id: string }[], viewerId: string | null, hidden?: Set<string>): Promise<EventPost[]> {
  const views = await hydratePosts(rows.map((r) => r.id), viewerId, { hidden });
  return rows.map((r) => views.get(r.id)).filter(isEvent);
}

type ClubEventsQuery = {
  /** The ones that are over, latest first. Otherwise what's coming up, soonest first. */
  past?: boolean;
  /** Leave out the ones that were called off. */
  onlyOn?: boolean;
  /** The last event on the page before. */
  after?: string | null;
  limit?: number;
};

export async function clubEvents(
  clubId: string,
  viewerId: string | null,
  { past = false, onlyOn = false, after = null, limit = 20 }: ClubEventsQuery = {},
): Promise<{ items: EventPost[]; next: string | null }> {
  const hidden = await hiddenAuthorIds(viewerId);
  const key = sql`(${events.startsAt}, ${events.postId})`;
  const from = after ? sql`(select e.starts_at, e.post_id from events e where e.post_id = ${after})` : null;
  const rows = await db
    .select({ id: events.postId })
    .from(events)
    .innerJoin(posts, eq(posts.id, events.postId))
    .innerJoin(users, eq(users.id, posts.authorId))
    .where(
      and(
        eq(events.clubId, clubId),
        past ? lte(events.overAt, sql`now()`) : gt(events.overAt, sql`now()`),
        onlyOn ? isNull(events.cancelledAt) : undefined,
        isNull(posts.deletedAt),
        isNull(posts.removedAt),
        isNull(posts.takenOutAt),
        isNull(users.suspendedAt),
        hidden.size ? notInArray(posts.authorId, [...hidden]) : undefined,
        from ? (past ? sql`${key} < ${from}` : sql`${key} > ${from}`) : undefined,
      ),
    )
    .orderBy(...(past ? [desc(events.startsAt), desc(events.postId)] : [asc(events.startsAt), asc(events.postId)]))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  return { items: await load(page, viewerId, hidden), next: rows.length > limit ? page[limit - 1].id : null };
}

/**
 * What someone said they're going to, soonest first. Only ever shown to them.
 * With `within`, it's what starts in that many milliseconds or has started
 * already, and includes what was called off: that's when it matters most.
 */
export async function goingTo(userId: string, { within, limit = 10 }: { within?: number; limit?: number } = {}): Promise<EventPost[]> {
  const rows = await db
    .select({ id: events.postId })
    .from(eventGuests)
    .innerJoin(events, eq(events.postId, eventGuests.postId))
    .where(
      and(
        eq(eventGuests.userId, userId),
        gt(events.overAt, sql`now()`),
        within === undefined ? isNull(events.cancelledAt) : lte(events.startsAt, new Date(Date.now() + within)),
      ),
    )
    .orderBy(asc(events.startsAt), asc(events.postId))
    .limit(limit);
  return load(rows, userId);
}

export type EventGuest = UserSummary & { youBlocked: boolean };

/**
 * Who's going, by username, for members of its club. If someone blocked you,
 * you won't find out here where they'll be. If you blocked them, you're shown
 * they're going, because you may want to know that before you do.
 */
export async function eventGuestList(postId: string, viewerId: string, after: string | null = null, limit = 50): Promise<{ items: EventGuest[]; next: string | null }> {
  const blocked = (by: SQL | typeof users.id, target: SQL | typeof users.id) =>
    db.select({ x: sql`1` }).from(blocks).where(and(sql`${blocks.blockerId} = ${by}`, sql`${blocks.blockedId} = ${target}`));
  const me = sql`${viewerId}::uuid`;
  const [club] = await db
    .select({ id: events.clubId })
    .from(events)
    .innerJoin(clubMembers, and(eq(clubMembers.clubId, events.clubId), eq(clubMembers.userId, viewerId)))
    .where(eq(events.postId, postId));
  if (!club) throw new AppError("Only the club's members can see who's going.", "forbidden");
  const rows = await db
    .select({ user: users, youBlocked: sql<boolean>`${exists(blocked(me, users.id))}` })
    .from(eventGuests)
    .innerJoin(users, eq(users.id, eventGuests.userId))
    .where(and(eq(eventGuests.postId, postId), isNull(users.suspendedAt), notExists(blocked(users.id, me)), after ? gt(users.username, after) : undefined))
    .orderBy(asc(users.username))
    .limit(limit + 1);
  const items = rows.slice(0, limit).map((r) => ({ ...toUserSummary(r.user), youBlocked: r.youBlocked }));
  return { items, next: rows.length > limit ? items[limit - 1].username : null };
}
