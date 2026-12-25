import { notFound } from "next/navigation";
import Link from "next/link";
import { Eye } from "lucide-react";
import { EmptyState } from "@/components/feed";
import { ModerationLog } from "@/components/moderation-log";
import { PageHeader } from "@/components/page-header";
import { runsClub } from "@/lib/clubs";
import { parseCursor } from "@/lib/ids";
import { getViewer } from "@/server/auth/viewer";
import { getClub } from "@/server/services/clubs";
import { transparencyLog } from "@/server/services/moderation";

export const metadata = { title: "What the mods did" };

type Props = { params: Promise<{ handle: string }>; searchParams: Promise<{ cursor?: string }> };

export default async function ClubLogPage({ params, searchParams }: Props) {
  const viewer = await getViewer();
  const club = await getClub((await params).handle, viewer?.id ?? null);
  if (!club) notFound();
  const { items, nextCursor } = await transparencyLog(parseCursor((await searchParams).cursor), { clubId: club.id });
  return (
    <>
      <PageHeader title="What the mods did" subtitle={club.name} back />
      <p className="border-b border-line p-4 text-[15px]">
        Everything this club&apos;s owner and mods did to look after it. We don&apos;t say which of them did it, or whose post or membership it was. It&apos;s in the{" "}
        <Link href="/transparency" className="link">
          transparency log
        </Link>{" "}
        too, with everything else.
      </p>
      {items.length ? (
        <ModerationLog items={items} inClub staff={runsClub(club.membership?.role)} />
      ) : (
        <EmptyState title="Nothing so far" icon={<Eye />}>
          The mods haven&apos;t had to step in.
        </EmptyState>
      )}
      {nextCursor ? (
        <div className="px-4 py-5 text-center">
          <Link href={`/clubs/${club.handle}/log?cursor=${nextCursor}`} className="btn-outline">
            Older entries
          </Link>
        </div>
      ) : null}
    </>
  );
}
