import { ConfirmEmailPrompt } from "@/components/confirm-email-prompt";
import { PageHeader } from "@/components/page-header";
import { getViewerInfo, requireViewer } from "@/server/auth/viewer";
import { TodayForm } from "./today-form";

export const metadata = { title: "Add to Today" };

export default async function AddToTodayPage() {
  await requireViewer("/compose/today");
  const viewer = (await getViewerInfo())!;
  return (
    <>
      <PageHeader title="Add to Today" subtitle="Gone in 24 hours" back />
      {viewer.confirmEmail ? <ConfirmEmailPrompt email={viewer.confirmEmail} /> : <TodayForm />}
    </>
  );
}
