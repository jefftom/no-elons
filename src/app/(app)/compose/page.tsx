import Link from "next/link";
import { Hourglass } from "lucide-react";
import { Composer } from "@/components/composer";
import { PageHeader } from "@/components/page-header";
import { QuoteCard } from "@/components/post-card";
import { getViewerInfo, requireViewer } from "@/server/auth/viewer";
import { getClub } from "@/server/services/clubs";
import { getPost } from "@/server/services/feeds";
import { isUuid } from "@/lib/ids";

export const metadata = { title: "New post" };

export default async function ComposePage({ searchParams }: { searchParams: Promise<{ quote?: string; reply?: string; club?: string }> }) {
  const sp = await searchParams;
  await requireViewer("/compose");
  const viewer = (await getViewerInfo())!;
  const quoteId = isUuid(sp.quote) ? sp.quote : undefined;
  const replyId = isUuid(sp.reply) ? sp.reply : undefined;
  const quoted = quoteId ? await getPost(quoteId, viewer.id) : null;
  const replyTo = replyId ? await getPost(replyId, viewer.id) : null;
  // Someone who can't post in the club gets an ordinary new post instead, and the page says which it is.
  const asked = typeof sp.club === "string" && !quoted && !replyTo ? await getClub(sp.club, viewer.id) : null;
  const club = asked?.membership && !asked.closed ? asked : null;

  return (
    <>
      <PageHeader
        title={quoted ? "Quote post" : replyTo ? "Reply" : "New post"}
        subtitle={club ? <>In <bdi>{club.name}</bdi></> : null}
        back
        right={
          quoted || replyTo || club ? null : (
            <Link href="/compose/today" className="btn-outline shrink-0" title="Share something that's gone in 24 hours">
              <Hourglass size={15} /> Add to Today
            </Link>
          )
        }
      />
      {replyTo && replyTo.state === "ok" ? (
        <p className="px-4 pt-3 text-sm text-muted">
          Replying to <span className="font-semibold text-accent">@{replyTo.author.username}</span>
        </p>
      ) : null}
      <Composer
        viewer={viewer}
        autoFocus
        openAfterPost
        quoteOfId={quoted && quoted.state === "ok" ? quoted.id : undefined}
        replyToId={replyTo && replyTo.state === "ok" ? replyTo.id : undefined}
        clubId={club?.id}
        placeholder={quoted ? "Add your take…" : replyTo ? "Post your reply" : club ? `Post in ${club.name}` : "What's going on?"}
      >
        {quoted ? <QuoteCard quote={quoted.state === "ok" ? quoted : "unavailable"} /> : null}
      </Composer>
    </>
  );
}
