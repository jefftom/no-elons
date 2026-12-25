import { notFound } from "next/navigation";
import Link from "next/link";
import { Avatar } from "@/components/avatar";
import { members as countOf } from "@/components/club-row";
import { PageHeader } from "@/components/page-header";
import { canRemoveMember, CLUB_ROLE_LABEL, runsClub } from "@/lib/clubs";
import { USERNAME_RE } from "@/lib/limits";
import { getViewer } from "@/server/auth/viewer";
import { clubStaff, getClub, ordinaryMembers, removedFromClub, type ClubMember } from "@/server/services/clubs";
import type { UserSummary } from "@/server/views";
import { PersonButtons, type PersonAction } from "./person-buttons";

export const metadata = { title: "People in this club" };

type Props = { params: Promise<{ handle: string }>; searchParams: Promise<{ after?: string }> };

export default async function ClubPeoplePage({ params, searchParams }: Props) {
  const viewer = await getViewer();
  const club = await getClub((await params).handle, viewer?.id ?? null);
  if (!club) notFound();
  const { after } = await searchParams;
  const role = club.membership?.role ?? null;
  const [staff, rest, removed] = await Promise.all([
    clubStaff(club.id),
    viewer && role ? ordinaryMembers(club.id, viewer.id, typeof after === "string" && USERNAME_RE.test(after) ? after : null) : null,
    viewer && runsClub(role) ? removedFromClub(viewer.id, club.id) : [],
  ]);

  function actionsFor(m: ClubMember): PersonAction[] {
    if (!viewer || m.id === viewer.id) return [];
    return [
      ...(role === "owner" && m.clubRole === "member" ? (["make_mod"] as const) : []),
      ...(role === "owner" && m.clubRole === "mod" ? (["hand_over", "stop_mod"] as const) : []),
      ...(canRemoveMember(role, m.clubRole) ? (["remove"] as const) : []),
    ];
  }
  const row = (u: UserSummary, note: string | null, actions: PersonAction[]) => (
    <li key={u.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
      <Avatar user={u} size={40} />
      <Link href={`/@${u.username}`} className="min-w-0 flex-1 leading-tight hover:underline">
        <span className="block truncate font-bold">{u.displayName}</span>
        <span className="block truncate text-sm text-muted">
          @{u.username}
          {note ? ` · ${note}` : ""}
        </span>
      </Link>
      <PersonButtons club={{ id: club.id, name: club.name }} person={{ id: u.id, username: u.username }} actions={actions} />
    </li>
  );
  const heading = "px-4 pt-4 font-display text-xl font-extrabold tracking-tight";

  return (
    <>
      <PageHeader title="People" subtitle={`${club.name} · ${countOf(club.memberCount)}`} back />
      {!after ? (
        <section className="border-b border-line pb-1">
          <h2 className={heading}>Who runs it</h2>
          {staff.length ? <ul>{staff.map((m) => row(m, CLUB_ROLE_LABEL[m.clubRole], actionsFor(m)))}</ul> : <p className="px-4 py-3 text-muted">Nobody right now.</p>}
        </section>
      ) : null}
      <section className="border-b border-line pb-1">
        <h2 className={heading}>Members</h2>
        {!rest ? (
          <p className="px-4 py-3 text-[15px] text-muted">Only members can see who&apos;s in a club.</p>
        ) : rest.items.length ? (
          <ul>{rest.items.map((m) => row(m, null, actionsFor(m)))}</ul>
        ) : (
          <p className="px-4 py-3 text-[15px] text-muted">{after ? "That's everyone." : "Nobody else yet."}</p>
        )}
        {rest?.next ? (
          <div className="px-4 py-4 text-center">
            <Link href={`/clubs/${club.handle}/people?after=${rest.next}`} className="btn-outline">
              More members
            </Link>
          </div>
        ) : null}
      </section>
      {removed.length && !after ? (
        <section>
          <h2 className={heading}>Removed</h2>
          <p className="px-4 pt-1 text-sm text-muted">They can read the club, but can&apos;t rejoin until you let them back in. Only the owner and mods see this.</p>
          <ul>{removed.map((u) => row(u, null, ["let_back"]))}</ul>
        </section>
      ) : null}
    </>
  );
}
