import Link from "next/link";
import { CalendarPlus, MapPin } from "lucide-react";
import { calendarPage, eventState, type EventState } from "@/lib/events";
import type { EventPost, EventView, PostClub } from "@/server/views";
import { EventTime } from "./event-time";
import { GoingButton } from "./going-button";
import { PostBody } from "./post-body";

function CalendarPage({ event }: { event: EventView }) {
  const { month, day } = calendarPage(event);
  return (
    <span aria-hidden className="flex w-13 shrink-0 flex-col self-start overflow-hidden rounded-xl border border-line bg-surface text-center leading-none">
      <span className="bg-accent py-1 text-[11px] font-bold uppercase tracking-wide text-accent-ink">{month}</span>
      <span className="py-1.5 font-display text-xl font-extrabold tabular-nums">{day}</span>
    </span>
  );
}

function State({ state }: { state: EventState }) {
  if (state === "ahead") return null;
  const [text, tone] = { cancelled: ["Cancelled", "bg-danger/10 text-danger"], on: ["Happening now", "bg-repost-soft text-repost"], over: ["Over", "bg-surface-2 text-muted"] }[state];
  return <span className={`mb-1 inline-block rounded-full px-2 py-0.5 text-xs font-bold ${tone}`}>{text}</span>;
}

export const goingText = (event: EventView, state: EventState) =>
  state === "over" || state === "cancelled" ? `${event.goingCount} ${event.goingCount === 1 ? "was" : "were"} going` : `${event.goingCount} going`;

/** When, where and who, on a post that's an event. */
export function EventCard({ postId, event, club }: { postId: string; event: EventView; club: PostClub | null }) {
  const state = eventState(event);
  const open = state === "ahead" || state === "on";
  return (
    <section aria-label="Event" data-event className="mt-2 overflow-hidden rounded-2xl border border-line">
      <div className="flex gap-3 p-3.5">
        <CalendarPage event={event} />
        <div className="min-w-0 flex-1">
          <State state={state} />
          <h2 dir="auto" className={`font-display text-lg font-extrabold leading-snug tracking-tight [overflow-wrap:anywhere] ${state === "cancelled" ? "line-through" : ""}`}>
            {event.title}
          </h2>
          <EventTime event={event} className="mt-0.5 block text-[15px]" />
          <div className="mt-0.5 flex gap-1.5 text-[15px] text-muted">
            <MapPin size={16} className="mt-[3px] shrink-0" aria-label="Where" />
            <PostBody body={event.place} className="min-w-0" />
          </div>
        </div>
      </div>
      <div className="flex min-h-13 flex-wrap items-center gap-x-4 gap-y-1 border-t border-line px-3.5 py-2 text-sm">
        <span className="font-semibold">{goingText(event, state)}</span>
        {open ? (
          // A file, so not something for the router to load.
          <a href={`/p/${postId}/calendar`} className="pointer-events-auto relative inline-flex items-center gap-1.5 font-semibold text-muted hover:underline">
            <CalendarPlus size={15} /> Add to calendar
          </a>
        ) : null}
        {open && club && !club.takenOut ? (
          <span className="pointer-events-auto relative ml-auto">
            {club.joined ? (
              <GoingButton postId={postId} going={event.going} />
            ) : (
              <Link href={`/clubs/${club.handle}`} className="font-semibold text-accent hover:underline">
                Join the club to go
              </Link>
            )}
          </span>
        ) : null}
      </div>
    </section>
  );
}

/** One line of a list of events. `yours` is for a list of what you're going to, which can be in any of your clubs. */
export function EventRow({ post, yours = false }: { post: EventPost; yours?: boolean }) {
  const { event } = post;
  const state = eventState(event);
  const open = state === "ahead" || state === "on";
  return (
    <Link href={`/p/${post.id}`} data-event-row className="flex items-center gap-3 px-4 py-3 hover:bg-surface-2/50">
      <CalendarPage event={event} />
      <span className="min-w-0 flex-1 leading-snug">
        {state === "over" ? null : <State state={state} />}
        <span dir="auto" className={`block truncate font-bold ${state === "cancelled" ? "line-through" : ""}`}>
          {event.title}
        </span>
        <EventTime event={event} className="block text-sm" />
        <span className="block truncate text-sm text-muted">
          {yours && post.club ? (
            <>
              {post.club.takenOut ? "Taken out of " : ""}
              <bdi>{post.club.name}</bdi>
            </>
          ) : (
            <>
              {goingText(event, state)}
              {event.going && open ? ", and you’re one of them" : ""}
            </>
          )}
          {" · "}
          <bdi>{event.place}</bdi>
        </span>
      </span>
    </Link>
  );
}

/** A smaller one, for inside a quoted post, which is already a link itself. Moderators see it too, so it leaves nothing out. */
export function EventLine({ event }: { event: EventView }) {
  return (
    <div className="flex gap-3 border-t border-line px-3.5 py-2.5">
      <CalendarPage event={event} />
      <div className="min-w-0 leading-snug">
        <State state={eventState(event)} />
        <p dir="auto" className="font-bold [overflow-wrap:anywhere]">
          {event.title}
        </p>
        <EventTime event={event} className="block text-sm text-muted" />
        <p dir="auto" className="text-sm text-muted [overflow-wrap:anywhere]">
          {event.place}
        </p>
      </div>
    </div>
  );
}
