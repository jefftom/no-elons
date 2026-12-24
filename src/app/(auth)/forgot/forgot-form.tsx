"use client";

import Link from "next/link";
import { useActionState } from "react";
import { forgotPasswordAction } from "@/app/actions/auth";
import { FormMessage, SubmitButton } from "@/components/submit-button";

export function ForgotForm({ username }: { username: string }) {
  const [state, action] = useActionState(forgotPasswordAction, { ok: true });
  if (state.ok && "sent" in state && state.sent) {
    return (
      <div role="status" className="flex flex-col gap-3 text-[15px] text-muted">
        <h1 className="font-display text-3xl font-black tracking-tight text-ink">Check your email</h1>
        <p>If that account exists, a link to choose a new password is on its way. It works once, for one hour.</p>
        <p>Nothing after a few minutes? Look in your spam folder, or check that you typed the username or email you signed up with.</p>
        <Link href="/login" className="font-semibold text-accent hover:underline">
          Back to log in
        </Link>
      </div>
    );
  }
  return (
    <>
      <h1 className="font-display text-3xl font-black tracking-tight">Forgot your password?</h1>
      <p className="mt-1 text-[15px] text-muted">We&apos;ll email you a link to choose a new one.</p>
      <form action={action} className="mt-6 flex flex-col gap-4">
        <div>
          <label htmlFor="identifier" className="label">
            Username or email
          </label>
          <input id="identifier" name="identifier" defaultValue={username} autoComplete="username" autoCapitalize="none" required className="input" />
        </div>
        <FormMessage state={state} />
        <SubmitButton pendingText="Sending…" className="btn-primary h-11 text-[15px]">
          Email me a link
        </SubmitButton>
      </form>
    </>
  );
}
