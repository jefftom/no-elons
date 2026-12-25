import { notFound } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { requireModerator } from "@/server/auth/viewer";
import { todayForModerators } from "@/server/services/today";
import { isUuid } from "@/lib/ids";
import { RemoveTodayForm, RestoreTodayForm } from "../../mod-forms";
import { ReportedToday } from "../../reported-today";

export const metadata = { title: "Moderate" };

export default async function ModerateTodayPage({ params }: { params: Promise<{ id: string }> }) {
  await requireModerator();
  const { id } = await params;
  const today = isUuid(id) ? (await todayForModerators([id])).get(id) : null;
  if (!today) notFound();
  return (
    <>
      <PageHeader title="Moderate Today" subtitle={`by @${today.author.username}`} back />
      <div className="flex flex-col gap-4 p-4">
        <ReportedToday today={today} />
        <div className="rounded-xl border border-line p-4">{today.state === "removed" ? <RestoreTodayForm todayId={id} /> : <RemoveTodayForm todayId={id} />}</div>
      </div>
    </>
  );
}
