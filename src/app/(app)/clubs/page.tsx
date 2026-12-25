import Link from "next/link";
import { Plus, Search, Users } from "lucide-react";
import { ClubRow } from "@/components/club-row";
import { EventRow } from "@/components/event-card";
import { EmptyState } from "@/components/feed";
import { PageHeader } from "@/components/page-header";
import { CLUB_ROLE_LABEL } from "@/lib/clubs";
import { MAX_QUERY_CHARS } from "@/lib/feed-source";
import { shareCard } from "@/lib/share";
import { getViewer } from "@/server/auth/viewer";
import { clubsOf, findClubs } from "@/server/services/clubs";
import { goingTo } from "@/server/services/events";

export const metadata = shareCard({ title: "Clubs", description: "Find your people on NoElons. Every club has its own timeline, newest first.", path: "/clubs" });

export default async function ClubsPage({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  const { q } = await searchParams;
  const query = typeof q === "string" ? q.trim().slice(0, MAX_QUERY_CHARS) : "";
  const viewer = await getViewer();
  const [mine, found, going] = await Promise.all([viewer ? clubsOf(viewer.id) : [], findClubs(query), viewer && !query ? goingTo(viewer.id) : []]);
  const joined = new Set(mine.map((c) => c.id));
  const others = query ? found : found.filter((c) => !joined.has(c.id));
  return (
    <>
      <PageHeader
        title="Clubs"
        subtitle="A place for each thing you're into"
        right={
          viewer ? (
            <Link href="/clubs/new" className="btn-primary shrink-0">
              <Plus size={16} /> Start a club
            </Link>
          ) : null
        }
      />
      <form action="/clubs" role="search" className="relative border-b border-line p-4">
        <Search size={18} className="pointer-events-none absolute left-7 top-1/2 -translate-y-1/2 text-muted" />
        <input type="search" name="q" key={query} defaultValue={query} maxLength={MAX_QUERY_CHARS} placeholder="Find a club" aria-label="Find a club" className="input pl-10" />
      </form>
      {going.length ? (
        <section className="border-b border-line pb-2">
          <h2 className="px-4 pt-4 pb-1 font-display text-xl font-extrabold tracking-tight">You&apos;re going to</h2>
          {going.map((p) => (
            <EventRow key={p.id} post={p} yours />
          ))}
        </section>
      ) : null}
      {mine.length && !query ? (
        <section className="border-b border-line pb-2">
          <h2 className="px-4 pt-4 pb-1 font-display text-xl font-extrabold tracking-tight">Your clubs</h2>
          {mine.map((c) => (
            <ClubRow key={c.id} club={c} note={c.role === "member" ? undefined : CLUB_ROLE_LABEL[c.role]} />
          ))}
        </section>
      ) : null}
      {others.length ? (
        <section>
          <h2 className="px-4 pt-4 font-display text-xl font-extrabold tracking-tight">{query ? `Clubs matching “${query}”` : mine.length ? "More clubs" : "Every club"}</h2>
          <p className="px-4 pb-1 text-sm text-muted">Most members first. That&apos;s the only thing that orders them.</p>
          {others.map((c) => (
            <ClubRow key={c.id} club={c} note={joined.has(c.id) ? "You're in it" : undefined} />
          ))}
        </section>
      ) : query ? (
        <EmptyState title={`No clubs match “${query}”`} icon={<Users />}>
          Try another word{viewer ? ", or start one yourself" : ""}.
        </EmptyState>
      ) : mine.length ? null : (
        <EmptyState title="No clubs yet" icon={<Users />}>
          {viewer ? "Start the first one. All it needs is a name." : "Members can start one about anything."}
        </EmptyState>
      )}
    </>
  );
}
