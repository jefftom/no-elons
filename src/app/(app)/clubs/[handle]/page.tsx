import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "next/link";
import { CalendarPlus, ChevronDown, Users } from "lucide-react";
import { ClubInHome, JoinButton } from "@/components/club-buttons";
import { members } from "@/components/club-row";
import { Composer } from "@/components/composer";
import { EventRow } from "@/components/event-card";
import { EmptyState, Feed } from "@/components/feed";
import { PageHeader } from "@/components/page-header";
import { PostBody } from "@/components/post-body";
import { runsClub } from "@/lib/clubs";
import { parseCursor } from "@/lib/ids";
import { shareCard } from "@/lib/share";
import { shorten } from "@/lib/text";
import { getViewerInfo } from "@/server/auth/viewer";
import { clubStaff, getClub } from "@/server/services/clubs";
import { clubEvents } from "@/server/services/events";
import { clubFeed } from "@/server/services/feeds";

type Props = { params: Promise<{ handle: string }>; searchParams: Promise<{ cursor?: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const club = await getClub((await params).handle, null);
  if (!club) return { title: "Club", robots: { index: false } };
  return shareCard({ title: club.name, description: shorten(club.about, 200) || `${club.name} is a club on NoElons.`, path: `/clubs/${club.handle}` });
}

export default async function ClubPage({ params, searchParams }: Props) {
  const viewer = await getViewerInfo();
  const club = await getClub((await params).handle, viewer?.id ?? null);
  if (!club) notFound();
  const cursor = parseCursor((await searchParams).cursor);
  const [page, staff, coming] = await Promise.all([
    clubFeed(club.id, viewer?.id ?? null, cursor),
    clubStaff(club.id),
    cursor ? null : clubEvents(club.id, viewer?.id ?? null, { onlyOn: true, limit: 3 }),
  ]);
  const { membership } = club;
  const runs = runsClub(membership?.role);
  const base = `/clubs/${club.handle}`;
  const quiet = "font-semibold text-muted hover:underline";
  return (
    <>
      <PageHeader
        title={<bdi>{club.name}</bdi>}
        subtitle="Newest first"
        back
        right={
          runs ? (
            <Link href={`${base}/edit`} className="btn-outline shrink-0">
              Edit club
            </Link>
          ) : (club.closed || club.shutOut) && !membership ? null : (
            <JoinButton club={club} joined={!!membership} signedIn={!!viewer} />
          )
        }
      />
      {!cursor ? (
        <section className="flex flex-col gap-3 border-b border-line p-4" aria-label="About this club">
          {club.about ? <PostBody body={club.about} className="text-[15px] leading-6" /> : null}
          <p className="text-sm text-muted">
            {members(club.memberCount)}
            {staff.length ? (
              <>
                {" · Run by "}
                {staff.slice(0, 4).map((s, i) => (
                  <span key={s.id}>
                    {i ? ", " : ""}
                    <Link href={`/@${s.username}`} className="link">
                      @{s.username}
                    </Link>
                  </span>
                ))}
                {staff.length > 4 ? ` and ${staff.length - 4} more` : ""}
              </>
            ) : null}
          </p>
          {club.rules ? (
            <details className="group rounded-xl border border-line">
              <summary className="flex cursor-pointer items-center justify-between px-3.5 py-2.5 text-sm font-bold">
                Club rules
                <ChevronDown size={16} className="text-muted transition-transform group-open:rotate-180" />
              </summary>
              <PostBody body={club.rules} className="px-3.5 pb-3 text-[15px] leading-6" />
            </details>
          ) : null}
          {club.closed ? <p className="rounded-xl bg-surface-2 px-3.5 py-2.5 text-sm">This club is closed. You can still read it, but nobody can join or post.</p> : null}
          {club.shutOut ? <p className="rounded-xl bg-surface-2 px-3.5 py-2.5 text-sm">This club&apos;s mods removed you, so you can&apos;t rejoin or post here. You can still read it.</p> : null}
          {membership ? <ClubInHome club={club} inHome={membership.inHome} label={<span className="font-semibold">Show its posts in your Home</span>} /> : null}
          <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            <Link href={`${base}/events`} className={quiet}>
              Events
            </Link>
            <Link href={`${base}/people`} className={quiet}>
              People
            </Link>
            <Link href={`${base}/log`} className={quiet}>
              What the mods did
            </Link>
            {viewer && membership?.role !== "owner" ? (
              <Link href={`/report?club=${club.handle}`} className={quiet}>
                Report club
              </Link>
            ) : null}
            {viewer && viewer.role !== "user" ? (
              <Link href={`/admin/club/${club.handle}`} className={quiet}>
                Moderate
              </Link>
            ) : null}
          </p>
        </section>
      ) : null}
      {coming?.items.length ? (
        <section className="border-b border-line pb-2">
          <div className="flex items-baseline justify-between px-4 pt-4 pb-1">
            <h2 className="font-display text-xl font-extrabold tracking-tight">Coming up</h2>
            <Link href={`${base}/events`} className="text-sm font-semibold text-accent hover:underline">
              All events
            </Link>
          </div>
          {coming.items.map((p) => (
            <EventRow key={p.id} post={p} />
          ))}
        </section>
      ) : null}
      {viewer && membership && !club.closed && !cursor ? (
        <div className="border-b border-line">
          <Composer viewer={viewer} clubId={club.id} placeholder={`Post in ${club.name}`} />
          <p className="px-4 pb-3 pl-[72px]">
            <Link href={`${base}/events/new`} className="inline-flex items-center gap-1.5 text-sm font-semibold text-accent hover:underline">
              <CalendarPlus size={16} /> Make an event
            </Link>
          </p>
        </div>
      ) : null}
      <Feed
        page={page}
        source={{ feed: "club", club: club.handle }}
        viewer={viewer}
        basePath={base}
        hasCursor={!!cursor}
        empty={
          <EmptyState title="Nothing here yet" icon={<Users />}>
            {membership ? "Say hello. Someone has to go first." : "Nobody has posted in this club yet."}
          </EmptyState>
        }
      />
    </>
  );
}
