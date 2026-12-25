import { notFound } from "next/navigation";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { JoinButton } from "@/components/club-buttons";
import { runsClub } from "@/lib/clubs";
import { requireViewer } from "@/server/auth/viewer";
import { getClub } from "@/server/services/clubs";
import { EditClubForm } from "../../club-forms";
import { CloseClubButton } from "./close-club-button";

export const metadata = { title: "Edit club" };

export default async function EditClubPage({ params }: { params: Promise<{ handle: string }> }) {
  const { handle } = await params;
  const viewer = await requireViewer(`/clubs/${handle}/edit`);
  const club = await getClub(handle, viewer.id);
  if (!club || !runsClub(club.membership?.role)) notFound();
  const owner = club.membership?.role === "owner";
  return (
    <>
      <PageHeader title="Edit club" subtitle={club.name} back />
      <EditClubForm club={club} />
      <section className="border-b border-line p-4">
        <h2 className="font-display text-xl font-extrabold tracking-tight">People</h2>
        <p className="mt-1 mb-3 text-sm text-muted">{owner ? "Choose mods, remove members, let people back in, or hand the club to someone else." : "Remove members, or let people back in."}</p>
        <Link href={`/clubs/${club.handle}/people`} className="btn-outline">
          Manage people
        </Link>
      </section>
      <section className="p-4">
        {owner ? (
          <>
            <h2 className="font-display text-xl font-extrabold tracking-tight">{club.closed ? "Open it again" : "Close the club"}</h2>
            <p className="mt-1 mb-3 text-sm text-muted">
              {club.closed ? "People will be able to join and post again." : "It stays up to read, but nobody can join or post. You can open it again whenever you like."}
            </p>
            <CloseClubButton club={{ id: club.id, name: club.name }} closed={club.closed} />
          </>
        ) : (
          <>
            <h2 className="font-display text-xl font-extrabold tracking-tight">Leave the club</h2>
            <p className="mt-1 mb-3 text-sm text-muted">You&apos;ll stop being a mod.</p>
            <JoinButton club={club} joined signedIn />
          </>
        )}
      </section>
    </>
  );
}
