import Link from "next/link";
import { connection } from "next/server";
import { confirmationFor } from "@/server/services/email-address";
import { ConfirmForm } from "./confirm-form";

export const metadata = { title: "Confirm your email", robots: { index: false } };

export default async function ConfirmPage({ params }: { params: Promise<{ token: string }> }) {
  await connection();
  const { token } = await params;
  const found = await confirmationFor(token);
  if (!found) {
    return (
      <>
        <h1 className="font-display text-3xl font-black tracking-tight">That link doesn&apos;t work</h1>
        <p className="mt-2 text-[15px] text-muted">
          It has expired or was already used. If you still can&apos;t post, send yourself a new one from Settings.
        </p>
        <Link href="/settings#email" className="btn-primary mt-6 flex h-11 w-full text-[15px]">
          Go to Settings
        </Link>
      </>
    );
  }
  return (
    <>
      <h1 className="font-display text-3xl font-black tracking-tight">Confirm your email</h1>
      <p className="mt-2 text-[15px] text-muted">
        Use <strong className="break-words text-ink">{found.email}</strong> for the NoElons account <strong className="text-ink">@{found.username}</strong>?
      </p>
      <ConfirmForm token={token} />
      <p className="mt-4 text-sm text-muted">Not your account? Close this page and nothing will happen.</p>
    </>
  );
}
