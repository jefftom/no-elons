"use client";

import { useActionState } from "react";
import { confirmEmailAction } from "@/app/actions/email";
import { FormMessage, SubmitButton } from "@/components/submit-button";

export function ConfirmForm({ token }: { token: string }) {
  const [state, action] = useActionState(confirmEmailAction, { ok: true });
  return (
    <form action={action} className="mt-6 flex flex-col gap-4">
      <input type="hidden" name="token" value={token} />
      <FormMessage state={state} />
      <SubmitButton pendingText="Confirming…" className="btn-primary h-11 text-[15px]">
        Yes, that&apos;s me
      </SubmitButton>
    </form>
  );
}
