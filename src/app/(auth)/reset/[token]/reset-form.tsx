"use client";

import { useActionState } from "react";
import { resetPasswordAction } from "@/app/actions/auth";
import { FormMessage, SubmitButton } from "@/components/submit-button";

export function ResetForm({ token, username }: { token: string; username: string }) {
  const [state, action] = useActionState(resetPasswordAction, { ok: true });
  return (
    <form action={action} className="mt-6 flex flex-col gap-4">
      <input type="hidden" name="token" value={token} />
      {/* Hidden, so password managers save the new password against the right account. */}
      <input type="text" name="username" autoComplete="username" value={username} readOnly hidden />
      <div>
        <label htmlFor="password" className="label">
          New password
        </label>
        <input id="password" name="password" type="password" autoComplete="new-password" minLength={10} maxLength={200} required className="input" />
        <p className="mt-1 text-xs text-muted">At least 10 characters. A passphrase is great.</p>
      </div>
      <FormMessage state={state} />
      <SubmitButton pendingText="Saving…" className="btn-primary h-11 text-[15px]">
        Save new password
      </SubmitButton>
    </form>
  );
}
