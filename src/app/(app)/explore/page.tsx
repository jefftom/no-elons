import Link from "next/link";
import { ClubRow } from "@/components/club-row";
import { PageHeader } from "@/components/page-header";
import { PhotoGrid } from "@/components/photo-grid";
import { SearchBox, Trends } from "@/components/shell/right-rail";
import { UserRow } from "@/components/user-row";
import { getViewerInfo } from "@/server/auth/viewer";
import { findClubs } from "@/server/services/clubs";
import { photosFeed } from "@/server/services/feeds";
import { whoToFollow } from "@/server/services/relationships";

export const metadata = { title: "Explore" };

export default async function ExplorePage() {
  const viewer = await getViewerInfo();
  const [people, clubs, photos] = await Promise.all([
    whoToFollow(viewer?.id ?? null, 8),
    findClubs("", 4),
    photosFeed(viewer?.id ?? null, "everyone", null, 9),
  ]);
  return (
    <>
      <PageHeader title="Explore" subtitle="No “For You”. Just ways to find people and clubs." />
      <div className="p-4">
        <SearchBox />
      </div>
      <div className="px-4 pb-4 lg:hidden">
        <Trends limit={5} />
      </div>
      <section className="border-t border-line pb-2">
        <div className="flex items-baseline justify-between px-4 pt-4">
          <h2 className="font-display text-xl font-extrabold tracking-tight">Clubs</h2>
          <Link href="/clubs" className="text-sm font-semibold text-accent hover:underline">
            {clubs.length ? "See all" : "Start one"}
          </Link>
        </div>
        <p className="px-4 pb-1 text-sm text-muted">{clubs.length ? "A place for each thing you're into. Most members first." : "Nobody has started one yet."}</p>
        {clubs.map((c) => (
          <ClubRow key={c.id} club={c} />
        ))}
      </section>
      {people.length ? (
        <section className="border-t border-line">
          <h2 className="px-4 pt-4 pb-1 font-display text-xl font-extrabold tracking-tight">People to follow</h2>
          <p className="px-4 pb-2 text-sm text-muted">Followed by people you follow, then the most-followed accounts. Only people who&apos;ve posted, and never our staff. That&apos;s it.</p>
          <div className="divide-y divide-line">
            {people.map((u) => (
              <UserRow key={u.id} user={u} following={false} viewerId={viewer?.id ?? null} />
            ))}
          </div>
        </section>
      ) : null}
      {photos.posts.length ? (
        <section className="border-t border-line">
          <div className="flex items-baseline justify-between px-4 pt-4 pb-3">
            <h2 className="font-display text-xl font-extrabold tracking-tight">Latest photos</h2>
            <Link href="/photos" className="text-sm font-semibold text-accent hover:underline">
              See all
            </Link>
          </div>
          <PhotoGrid posts={photos.posts} hideCounts={viewer?.hideCounts} />
        </section>
      ) : null}
    </>
  );
}
