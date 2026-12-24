import { getViewer } from "@/server/auth/viewer";
import { canSendEmail } from "@/server/email";
import { ForgotForm } from "./forgot-form";

export const metadata = { title: "Reset your password" };

export default async function ForgotPage() {
  const viewer = await getViewer();
  if (canSendEmail()) return <ForgotForm username={viewer?.username ?? ""} />;
  return (
    <>
      <h1 className="font-display text-3xl font-black tracking-tight">Forgot your password?</h1>
      <p className="mt-2 text-[15px] text-muted">This site can&apos;t send email yet, so it can&apos;t reset passwords. Ask whoever runs it for help.</p>
    </>
  );
}
