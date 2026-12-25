"use client";

import Link from "next/link";
import { useTransition } from "react";
import { joinClubAction, setClubInHomeAction } from "@/app/actions/clubs";

export function JoinButton({ club, joined, signedIn }: { club: { id: string; handle: string; name: string }; joined: boolean; signedIn: boolean }) {
  const [pending, startTransition] = useTransition();
  if (!signedIn) {
    return (
      <Link href={`/login?next=/clubs/${club.handle}`} className="btn-primary shrink-0">
        Log in to join
      </Link>
    );
  }
  return (
    <button
      type="button"
      disabled={pending}
      className={`${joined ? "btn-outline" : "btn-primary"} shrink-0`}
      onClick={() => {
        if (joined && !window.confirm(`Leave ${club.name}? Your posts stay in it, and you can join again.`)) return;
        startTransition(async () => {
          const res = await joinClubAction(club.id, !joined);
          if (!res.ok) alert(res.error);
        });
      }}
    >
      {joined ? "Leave" : "Join"}
    </button>
  );
}

/** Whether a club you're in puts its posts in your Home. */
export function ClubInHome({ club, inHome, label }: { club: { id: string; name: string }; inHome: boolean; label: React.ReactNode }) {
  const [pending, startTransition] = useTransition();
  return (
    <label className="flex cursor-pointer items-center justify-between gap-4 text-[15px]">
      <span className="min-w-0">{label}</span>
      <input
        type="checkbox"
        checked={inHome}
        disabled={pending}
        onChange={(e) => {
          const on = e.target.checked;
          startTransition(async () => {
            const res = await setClubInHomeAction(club.id, on);
            if (!res.ok) alert(res.error);
          });
        }}
        aria-label={`Show ${club.name} in Home`}
        className="size-5 shrink-0 accent-[var(--accent)]"
      />
    </label>
  );
}
