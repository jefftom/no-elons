import Link from "next/link";
import { connection } from "next/server";
import { resetLinkOwner } from "@/server/services/password-reset";
import { ResetForm } from "./reset-form";

export const metadata = { title: "Choose a new password", robots: { index: false } };

export default async function ResetPage({ params }: { params: Promise<{ token: string }> }) {
  await connection();
  const { token } = await params;
  const owner = await resetLinkOwner(token);
  if (!owner) {
    return (
      <>
        <h1 className="font-display text-3xl font-black tracking-tight">That link doesn&apos;t work</h1>
        <p className="mt-2 text-[15px] text-muted">Reset links work once, for one hour. This one has expired or was already used.</p>
        <Link href="/forgot" className="btn-primary mt-6 flex h-11 w-full text-[15px]">
          Get a new link
        </Link>
      </>
    );
  }
  return (
    <>
      <h1 className="font-display text-3xl font-black tracking-tight">Choose a new password</h1>
      <p className="mt-1 text-[15px] text-muted">
        For <strong className="text-ink">@{owner.username}</strong>. You&apos;ll be signed out everywhere, then you can log in with it.
      </p>
      <ResetForm token={token} username={owner.username} />
    </>
  );
}
