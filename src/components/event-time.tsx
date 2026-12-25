"use client";

import { eventWhen, yourTime } from "@/lib/events";
import type { EventView } from "@/server/views";
import { useIsLocal } from "./relative-time";

/** When an event is, on its own clock, and on yours if that's different. */
export function EventTime({ event, className = "" }: { event: EventView; className?: string }) {
  const local = useIsLocal();
  const yours = local ? yourTime(event) : null;
  return (
    // "Tomorrow" can become "Today" between the server and here. That isn't an error.
    <span className={className} suppressHydrationWarning>
      <time dateTime={event.startsAt.toISOString()} suppressHydrationWarning>
        {eventWhen(event)}
      </time>
      {yours ? (
        <>
          {" "}
          <span className="inline-block text-muted">({yours})</span>
        </>
      ) : null}
    </span>
  );
}
