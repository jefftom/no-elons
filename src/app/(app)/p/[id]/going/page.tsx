import { notFound } from "next/navigation";
import Link from "next/link";
import { Avatar } from "@/components/avatar";
import { PageHeader } from "@/components/page-header";
import { eventState } from "@/lib/events";
import { isUuid } from "@/lib/ids";
import { USERNAME_RE } from "@/lib/limits";
import { goingText } from "@/components/event-card";
import { getViewer } from "@/server/auth/viewer";
import { eventGuestList } from "@/server/services/events";
import { getPost } from "@/server/services/feeds";

export const metadata = { title: "Who’s going", robots: { index: false } };

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ after?: string }> };

export default async function GoingPage({ params, searchParams }: Props) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const viewer = await getViewer();
  const post = await getPost(id, viewer?.id ?? null);
  if (!post?.event) notFound();
  const { after } = await searchParams;
  const guests = viewer && post.club?.joined ? await eventGuestList(id, viewer.id, typeof after === "string" && USERNAME_RE.test(after) ? after : null) : null;
  return (
    <>
      <PageHeader title="Who’s going" subtitle={<><bdi>{post.event.title}</bdi> · {goingText(post.event, eventState(post.event))}</>} back />
      {!guests ? (
        <p className="px-4 py-6 text-[15px] text-muted">Only the club&apos;s members can see who&apos;s going.</p>
      ) : (
        <ul>
          {guests.items.map((g) => (
            <li key={g.id}>
              <Link href={`/@${g.username}`} className="flex items-center gap-3 px-4 py-3 hover:bg-surface-2/50">
                <Avatar user={g} size={40} />
                <span className="min-w-0 leading-tight">
                  <span className="block truncate font-bold">{g.displayName}</span>
                  <span className="block truncate text-sm text-muted">
                    @{g.username}
                    {g.id === post.author.id ? " · made this event" : ""}
                    {g.youBlocked ? " · you blocked them" : ""}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {guests && !guests.items.length ? <p className="px-4 py-6 text-[15px] text-muted">{after ? "That’s everyone." : "Nobody yet."}</p> : null}
      {guests?.next ? (
        <div className="px-4 py-4 text-center">
          <Link href={`/p/${id}/going?after=${guests.next}`} className="btn-outline">
            More people
          </Link>
        </div>
      ) : null}
    </>
  );
}
