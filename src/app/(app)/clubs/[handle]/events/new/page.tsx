import { notFound, redirect } from "next/navigation";
import { ConfirmEmailPrompt } from "@/components/confirm-email-prompt";
import { EventForm } from "@/components/event-form";
import { PageHeader } from "@/components/page-header";
import { getViewerInfo, requireViewer } from "@/server/auth/viewer";
import { getClub } from "@/server/services/clubs";

export const metadata = { title: "New event" };

export default async function NewEventPage({ params }: { params: Promise<{ handle: string }> }) {
  const { handle } = await params;
  await requireViewer(`/clubs/${handle}/events/new`);
  const viewer = (await getViewerInfo())!;
  const club = await getClub(handle, viewer.id);
  if (!club) notFound();
  // Its events page says why there's no button for them.
  if (!club.membership || club.closed) redirect(`/clubs/${club.handle}/events`);
  return (
    <>
      <PageHeader title="New event" subtitle={<>In <bdi>{club.name}</bdi></>} back />
      {viewer.confirmEmail ? <ConfirmEmailPrompt email={viewer.confirmEmail} /> : <EventForm clubId={club.id} />}
    </>
  );
}
