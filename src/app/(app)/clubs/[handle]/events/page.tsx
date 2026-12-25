import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "next/link";
import { CalendarDays, Plus } from "lucide-react";
import { EventRow } from "@/components/event-card";
import { EmptyState } from "@/components/feed";
import { PageHeader } from "@/components/page-header";
import { parseCursor } from "@/lib/ids";
import { shareCard } from "@/lib/share";
import { getViewer } from "@/server/auth/viewer";
import { getClub } from "@/server/services/clubs";
import { clubEvents } from "@/server/services/events";

type Props = { params: Promise<{ handle: string }>; searchParams: Promise<{ after?: string; before?: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const club = await getClub((await params).handle, null);
  if (!club) return { title: "Events", robots: { index: false } };
  return shareCard({ title: `Events in ${club.name}`, description: `What's coming up in ${club.name}, a club on NoElons.`, path: `/clubs/${club.handle}/events` });
}

export default async function ClubEventsPage({ params, searchParams }: Props) {
  const viewer = await getViewer();
  const club = await getClub((await params).handle, viewer?.id ?? null);
  if (!club) notFound();
  const sp = await searchParams;
  // `after` walks forward through what's coming up. `before` walks back through what's over.
  const after = parseCursor(sp.after);
  const before = parseCursor(sp.before);
  const none = { items: [], next: null };
  const [ahead, past] = await Promise.all([
    before ? none : clubEvents(club.id, viewer?.id ?? null, { after }),
    after ? none : clubEvents(club.id, viewer?.id ?? null, { past: true, after: before, limit: before ? 20 : 5 }),
  ]);
  const canAdd = !!club.membership && !club.closed;
  const base = `/clubs/${club.handle}/events`;
  const heading = "px-4 pt-4 pb-1 font-display text-xl font-extrabold tracking-tight";
  const more = (href: string, text: string) => (
    <div className="px-4 py-4 text-center">
      <Link href={href} className="btn-outline">
        {text}
      </Link>
    </div>
  );
  return (
    <>
      <PageHeader
        title="Events"
        subtitle={<bdi>{club.name}</bdi>}
        back
        right={
          canAdd ? (
            <Link href={`${base}/new`} className="btn-primary shrink-0">
              <Plus size={16} /> New event
            </Link>
          ) : null
        }
      />
      {ahead.items.length ? (
        <section className="border-b border-line pb-2">
          <h2 className={heading}>Coming up</h2>
          {ahead.items.map((p) => (
            <EventRow key={p.id} post={p} />
          ))}
          {ahead.next ? more(`${base}?after=${ahead.next}`, "Later events") : null}
        </section>
      ) : before ? null : (
        <EmptyState title="Nothing coming up" icon={<CalendarDays />}>
          {canAdd ? "Any member can make an event. All it needs is a time and a place." : club.closed ? "This club is closed, so there won't be new ones." : "Members can make events here. Join the club to go to them."}
        </EmptyState>
      )}
      {past.items.length ? (
        <section className="pb-2">
          <h2 className={heading}>Over</h2>
          {past.items.map((p) => (
            <EventRow key={p.id} post={p} />
          ))}
          {past.next ? more(`${base}?before=${past.next}`, "Earlier events") : null}
        </section>
      ) : null}
    </>
  );
}
