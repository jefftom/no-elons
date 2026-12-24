"use client";

import { useActionState, useState } from "react";
import { cancelInviteAction, createInviteAction } from "@/app/actions/invites";
import { FormMessage, SubmitButton } from "@/components/submit-button";
import { LIMITS } from "@/lib/limits";

/** `left` is null for admins, who have no limit and can make a link for a group. */
export function CreateInviteForm({ left }: { left: number | null }) {
  const [state, action] = useActionState(createInviteAction, { ok: true });
  return (
    <form action={action} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-3">
        {left === null ? (
          <div>
            <label htmlFor="people" className="label">
              For how many people?
            </label>
            <input id="people" name="people" type="number" min={1} max={LIMITS.peoplePerInvite} defaultValue={1} required className="input w-32" />
          </div>
        ) : null}
        <SubmitButton pendingText="Making a link…">Make an invite link</SubmitButton>
        {left !== null ? <span className="py-2 text-sm text-muted">{left === 1 ? "1 invite left" : `${left} invites left`}</span> : null}
      </div>
      <FormMessage state={state} />
    </form>
  );
}

export function InviteLink({ id, url, uses, maxUses }: { id: string; url: string; uses: number; maxUses: number }) {
  const [state, action] = useActionState(cancelInviteAction, { ok: true });
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      if (navigator.share && window.matchMedia("(pointer: coarse)").matches) return await navigator.share({ url });
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      /* They closed the share sheet, or the browser won't let us copy. The link is there to select. */
    }
  }

  return (
    <li className="card flex flex-col gap-2 p-3">
      <input readOnly value={url} onFocus={(e) => e.target.select()} aria-label="Invite link" className="input py-2 text-sm" />
      <div className="flex items-center gap-2">
        <span className="flex-1 text-sm text-muted">{maxUses === 1 ? "Not used yet" : `${uses} of ${maxUses} joined`}</span>
        <form action={action}>
          <input type="hidden" name="id" value={id} />
          <SubmitButton pendingText="Cancelling…" className="btn-outline">
            Cancel invite
          </SubmitButton>
        </form>
        <button type="button" onClick={copy} className="btn-primary" aria-live="polite">
          {copied ? "Copied" : "Share"}
        </button>
      </div>
      <FormMessage state={state} />
    </li>
  );
}
