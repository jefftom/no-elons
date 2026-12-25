/** Write side of events: the parts that happen inside someone else's transaction (posting, editing, leaving a club, blocking). */
import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import { overAt, type EventDetails } from "@/lib/events";
import { eventSchema, firstError, type EventInput } from "@/lib/validation";
import type { Executor } from "../db";
import { eventGuests, events, notifications, type EventRevision } from "../db/schema";
import { AppError } from "../errors";
import { notifyAll } from "./notify";

export type EventRow = typeof events.$inferSelect;

export function parseEvent(input: EventInput, now: Date, before?: EventDetails): EventDetails {
  const parsed = eventSchema(now, before).safeParse(input);
  if (!parsed.success) throw new AppError(firstError(parsed.error));
  return parsed.data;
}

/** Whoever makes an event is going to it, until they say otherwise. */
export async function addEvent(tx: Executor, post: { id: string; clubId: string; authorId: string }, details: EventDetails): Promise<void> {
  await tx.insert(events).values({ postId: post.id, clubId: post.clubId, ...details, overAt: overAt(details), goingCount: 1 });
  await tx.insert(eventGuests).values({ postId: post.id, userId: post.authorId });
}

export const eventRevision = ({ title, place, startsAt, endsAt, timeZone }: EventDetails): EventRevision => ({
  title,
  place,
  startsAt: startsAt.toISOString(),
  endsAt: endsAt?.toISOString() ?? null,
  timeZone,
});

export const sameEvent = (a: EventDetails, b: EventDetails): boolean => JSON.stringify(eventRevision(a)) === JSON.stringify(eventRevision(b));

export async function changeEvent(tx: Executor, postId: string, details: EventDetails): Promise<void> {
  await tx
    .update(events)
    .set({ ...details, overAt: overAt(details), revision: sql`${events.revision} + 1` })
    .where(eq(events.postId, postId));
}

/** Take people off events and put the counts right. `which` is written against `event_guests g` and `events e`. */
export async function dropGuests(tx: Executor, which: SQL): Promise<void> {
  await tx.execute(sql`
    with gone as (
      delete from event_guests g using events e where e.post_id = g.post_id and ${which}
      returning g.post_id
    )
    update events set going_count = greatest(going_count - n, 0)
    from (select post_id, count(*)::int as n from gone group by post_id) x
    where events.post_id = x.post_id
  `);
}

/** Someone left a club, or was removed, so they aren't going to what's coming up in it. Where they've been stays. */
export const leaveClubEvents = (tx: Executor, clubId: string, userId: string) =>
  dropGuests(tx, sql`e.club_id = ${clubId} and g.user_id = ${userId} and e.over_at > now()`);

/** Two people have shut each other out: neither goes to an event the other is putting on. */
export const leaveEachOthersEvents = (tx: Executor, a: string, b: string) =>
  dropGuests(
    tx,
    sql`e.over_at > now() and exists (
      select 1 from posts p where p.id = e.post_id
        and ((p.author_id = ${a} and g.user_id = ${b}) or (p.author_id = ${b} and g.user_id = ${a}))
    )`,
  );

/** Tell everyone who's going. Only the latest news about an event is worth having, so it replaces anything we said before. */
export async function tellGuests(tx: Executor, n: { postId: string; actorId: string; type: "event_change" | "event_cancel" }): Promise<void> {
  await tx.delete(notifications).where(and(eq(notifications.postId, n.postId), inArray(notifications.type, ["event_change", "event_cancel"])));
  const guests = await tx.select({ id: eventGuests.userId }).from(eventGuests).where(eq(eventGuests.postId, n.postId));
  await notifyAll(tx, { ...n, recipientIds: guests.map((g) => g.id) });
}
