import { notFound } from "next/navigation";
import { ClubRow } from "@/components/club-row";
import { PageHeader } from "@/components/page-header";
import { TodayCard } from "@/components/today/card";
import { QuoteCard } from "@/components/post-card";
import { getViewerInfo, requireViewer } from "@/server/auth/viewer";
import { getClub } from "@/server/services/clubs";
import { getPost } from "@/server/services/feeds";
import { getToday } from "@/server/services/today";
import { getUserById } from "@/server/services/users";
import { isUuid } from "@/lib/ids";
import { ReportForm } from "./report-form";

export const metadata = { title: "Report" };

export default async function ReportPage({ searchParams }: { searchParams: Promise<{ post?: string; user?: string; club?: string; today?: string }> }) {
  const sp = await searchParams;
  await requireViewer(`/report?${new URLSearchParams(sp as Record<string, string>).toString()}`);
  const viewer = (await getViewerInfo())!;
  const post = isUuid(sp.post) ? await getPost(sp.post, viewer.id) : null;
  // If it has gone in the meantime, `user` is there too, so they can still report whoever put it up.
  const today = !post && isUuid(sp.today) ? await getToday(viewer.id, sp.today) : null;
  const user = !post && !today && isUuid(sp.user) ? await getUserById(sp.user) : null;
  const club = !post && !today && !user && typeof sp.club === "string" ? await getClub(sp.club, viewer.id) : null;
  if (!post && !today && !user && !club) notFound();

  return (
    <>
      <PageHeader title={post ? "Report post" : today ? "Report from Today" : club ? "Report club" : `Report @${user!.username}`} back />
      <div className="p-4">
        <p className="mb-4 text-[15px] text-muted">
          Reports go to the moderation team. {club ? "Nobody in the club is told who reported it." : "You stay anonymous to the person you report."} Whatever we decide, the outcome is published (without your name) in the{" "}
          <a href="/transparency" className="link">
            transparency log
          </a>
          .
        </p>
        {post && post.state === "ok" ? <QuoteCard quote={post} /> : null}
        {today ? (
          <div className="flex items-center gap-3.5 rounded-xl border border-line p-3">
            {today.items[0].contentWarning ? null : (
              <div className="aspect-[9/16] w-24 shrink-0 overflow-hidden rounded-lg">
                <TodayCard item={today.items[0]} />
              </div>
            )}
            <p className="min-w-0 text-[15px]">
              Put in Today by <strong>@{today.person.username}</strong>. Once you report it, moderators can see it even after its 24 hours are up.
            </p>
          </div>
        ) : null}
        {club ? (
          <div className="overflow-hidden rounded-xl border border-line">
            <ClubRow club={club} />
          </div>
        ) : null}
        <div className="mt-4">
          <ReportForm postId={post?.id} userId={user?.id} clubId={club?.id} todayId={today?.items[0].id} />
        </div>
      </div>
    </>
  );
}
