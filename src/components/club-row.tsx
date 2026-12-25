import Link from "next/link";
import { Users } from "lucide-react";
import type { ClubSummary } from "@/server/services/clubs";

export const members = (n: number) => `${n} ${n === 1 ? "member" : "members"}`;

export function ClubRow({ club, note }: { club: ClubSummary; note?: string }) {
  return (
    <Link href={`/clubs/${club.handle}`} className="flex items-center gap-3 px-4 py-3 hover:bg-surface-2/50">
      <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent">
        <Users size={22} />
      </span>
      <span className="min-w-0 flex-1">
        <span dir="auto" className="block truncate font-bold">
          {club.name}
        </span>
        <span className="block truncate text-sm text-muted">
          {[members(club.memberCount), note, club.about.replace(/\s+/g, " ")].filter(Boolean).join(" · ")}
        </span>
      </span>
    </Link>
  );
}
