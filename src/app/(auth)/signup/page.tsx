import Link from "next/link";
import { redirect } from "next/navigation";
import { getViewer } from "@/server/auth/viewer";
import { getSignupMode } from "@/server/services/signups";
import { siteHost } from "@/server/settings";
import { SignupForm } from "./signup-form";

export const metadata = { title: "Join NoElons" };

export default async function SignupPage() {
  if (await getViewer()) redirect("/");
  const mode = await getSignupMode();
  if (mode !== "open") {
    return (
      <>
        <h1 className="font-display text-3xl font-black tracking-tight">{mode === "invite" ? "Invite only, for now" : "Not right now"}</h1>
        <p className="mt-2 text-[15px] text-muted">
          {mode === "invite"
            ? "We're letting people in a few at a time. If you know a member, ask them for an invite link. Until then, you can look around without an account."
            : "NoElons isn't taking new members at the moment. You can still look around without an account."}
        </p>
        <Link href="/everyone" className="btn-primary mt-6 flex h-11 w-full text-[15px]">
          Look around
        </Link>
        <p className="mt-4 text-center text-sm text-muted">
          Already have an account?{" "}
          <Link href="/login" className="font-semibold text-accent hover:underline">
            Log in
          </Link>
        </p>
      </>
    );
  }
  return (
    <>
      <h1 className="font-display text-3xl font-black tracking-tight">Join NoElons</h1>
      <p className="mt-1 text-[15px] text-muted">No algorithm. No blue-check tax. Just people.</p>
      <SignupForm site={siteHost()} />
    </>
  );
}
