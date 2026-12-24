"use client";

import Link from "next/link";
import { useActionState } from "react";
import { MailCheck } from "lucide-react";
import { resendConfirmationAction } from "@/app/actions/email";
import { FormMessage, SubmitButton } from "./submit-button";

/** Stands in for the composer until a new member confirms their address. */
export function ConfirmEmailPrompt({ email }: { email: string }) {
  const [state, action] = useActionState(resendConfirmationAction, { ok: true });
  const sent = state.ok && "sent" in state && state.sent;
  return (
    <form action={action} className="flex gap-3 p-4">
      <span className="grid size-11 shrink-0 place-items-center rounded-full bg-accent-soft text-accent">
        <MailCheck size={20} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-bold">Confirm your email to start posting</p>
        <p className="mt-0.5 text-[15px] text-muted">
          Open the link we sent to <strong className="break-words text-ink">{email}</strong>. You can look around, follow people and like posts in the meantime.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
          {sent ? (
            <p role="status" className="text-sm font-semibold text-repost">
              Sent. Check your spam folder too.
            </p>
          ) : (
            <SubmitButton pendingText="Sending…" className="btn-outline">
              Send it again
            </SubmitButton>
          )}
          <Link href="/settings#email" className="text-sm font-semibold text-accent hover:underline">
            Wrong address?
          </Link>
        </div>
        {state.ok ? null : (
          <div className="mt-3">
            <FormMessage state={state} />
          </div>
        )}
      </div>
    </form>
  );
}
