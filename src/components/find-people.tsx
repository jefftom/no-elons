"use client";

import { useState } from "react";
import type { UserSummary } from "@/server/views";
import { FOLLOW_GOAL, HIDE_FIND_PEOPLE_COOKIE } from "@/lib/onboarding";
import { UserRow } from "./user-row";

/** Gets a new member's timeline going. Shown on Home until they follow a few people, or hide it. */
export function FindPeople({ people, followingCount, viewerId }: { people: Array<UserSummary & { bio: string }>; followingCount: number; viewerId: string }) {
  // Keeps the first list. If rows changed as you followed, a second tap could land on someone else.
  const [shown] = useState(people);
  const [hidden, setHidden] = useState(false);
  if (hidden || !shown.length) return null;

  const done = followingCount >= FOLLOW_GOAL;
  const progress = Math.min(followingCount, FOLLOW_GOAL);

  function hide() {
    setHidden(true);
    document.cookie = `${HIDE_FIND_PEOPLE_COOKIE}=1; path=/; max-age=${365 * 86_400}; samesite=lax`;
  }

  return (
    <section aria-labelledby="find-people" className="border-b border-line pb-2">
      <div className="px-4 pt-4 pb-2">
        <div className="flex items-start justify-between gap-4">
          <h2 id="find-people" className="font-display text-xl font-extrabold tracking-tight">
            {done ? "Your timeline is up and running" : `Follow ${FOLLOW_GOAL} people to get started`}
          </h2>
          <button type="button" onClick={hide} className="shrink-0 py-1 text-sm font-semibold text-accent hover:underline">
            {done ? "Done" : "Hide"}
          </button>
        </div>
        <p className="mt-1 text-sm text-muted">
          {done ? "Their posts are below, newest first. Follow as many more as you like." : "Their posts will fill your Home, newest first. Nothing else gets added unless you ask for it."}
        </p>
        <div className="mt-3 flex items-center gap-3">
          <div role="progressbar" aria-label="People followed" aria-valuemin={0} aria-valuemax={FOLLOW_GOAL} aria-valuenow={progress} className="h-2 flex-1 overflow-hidden rounded-full bg-surface-3">
            <div className="h-full rounded-full bg-accent transition-[width] duration-300 motion-reduce:transition-none" style={{ width: `${(progress / FOLLOW_GOAL) * 100}%` }} />
          </div>
          <span className="text-sm font-semibold tabular-nums text-muted">
            {progress} of {FOLLOW_GOAL}
          </span>
        </div>
      </div>
      {shown.map((u) => (
        <UserRow key={u.id} user={u} following={false} viewerId={viewerId} />
      ))}
    </section>
  );
}
