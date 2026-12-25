import { notFound } from "next/navigation";
import { ClubRow } from "@/components/club-row";
import { PageHeader } from "@/components/page-header";
import { ruleTitle } from "@/lib/rules";
import { requireModerator } from "@/server/auth/viewer";
import { getClub } from "@/server/services/clubs";
import { RemoveClubForm, RestoreClubForm } from "../../mod-forms";

export const metadata = { title: "Moderate club" };

export default async function ModerateClubPage({ params }: { params: Promise<{ handle: string }> }) {
  const mod = await requireModerator();
  const club = await getClub((await params).handle, mod.id, { showRemoved: true });
  if (!club) notFound();
  return (
    <>
      <PageHeader title="Moderate club" subtitle={club.name} back />
      <div className="flex flex-col gap-4 p-4">
        {club.removed ? <p className="rounded-xl bg-danger/10 px-3 py-2 text-sm font-semibold text-danger">Removed for: {ruleTitle(club.removalRule)}</p> : null}
        <div className="overflow-hidden rounded-xl border border-line">
          <ClubRow club={club} />
        </div>
        {club.rules ? (
          <p dir="auto" className="whitespace-pre-wrap rounded-xl bg-surface-2 px-3.5 py-2.5 text-sm">
            {club.rules}
          </p>
        ) : null}
        <p className="text-sm text-muted">Removing a club takes down its page. Its posts stay on their authors&apos; profiles, so remove any that break a rule themselves.</p>
        <div className="rounded-xl border border-line p-4">{club.removed ? <RestoreClubForm handle={club.handle} /> : <RemoveClubForm handle={club.handle} />}</div>
      </div>
    </>
  );
}
