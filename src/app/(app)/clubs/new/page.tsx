import { ConfirmEmailPrompt } from "@/components/confirm-email-prompt";
import { PageHeader } from "@/components/page-header";
import { getViewerInfo, requireViewer } from "@/server/auth/viewer";
import { NewClubForm } from "../club-forms";

export const metadata = { title: "Start a club" };

export default async function NewClubPage() {
  await requireViewer("/clubs/new");
  const viewer = (await getViewerInfo())!;
  return (
    <>
      <PageHeader title="Start a club" back />
      {viewer.confirmEmail ? <ConfirmEmailPrompt email={viewer.confirmEmail} /> : <NewClubForm />}
    </>
  );
}
