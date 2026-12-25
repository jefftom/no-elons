"use client";

import { useTransition } from "react";
import { setClubClosedAction } from "@/app/actions/clubs";

export function CloseClubButton({ club, closed }: { club: { id: string; name: string }; closed: boolean }) {
  const [pending, startTransition] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      className={`btn-outline ${closed ? "" : "text-danger"}`}
      onClick={() => {
        if (!closed && !window.confirm(`Close ${club.name}? Nobody will be able to join or post until you open it again.`)) return;
        startTransition(async () => {
          const res = await setClubClosedAction(club.id, !closed);
          if (!res.ok) alert(res.error);
        });
      }}
    >
      {closed ? "Open the club" : "Close the club"}
    </button>
  );
}
