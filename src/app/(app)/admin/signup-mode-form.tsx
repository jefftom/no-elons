"use client";

import { useActionState } from "react";
import { setSignupModeAction } from "@/app/actions/invites";
import { FormMessage, SubmitButton } from "@/components/submit-button";
import { SIGNUP_MODES, type SignupMode } from "@/lib/signups";

export function SignupModeForm({ mode }: { mode: SignupMode }) {
  const [state, action] = useActionState(setSignupModeAction, { ok: true });
  const saved = state.ok && "saved" in state && state.saved;
  return (
    // Keyed, so the choice shown is the saved one after each change.
    <form key={mode} action={action} className="flex flex-col gap-3 border-b border-line p-4">
      <fieldset>
        <legend className="mb-2 font-bold">Who can join?</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {SIGNUP_MODES.map((m) => (
            <label key={m.mode} className="card flex cursor-pointer items-start gap-2.5 p-3">
              <input type="radio" name="mode" value={m.mode} defaultChecked={m.mode === mode} className="mt-1 accent-[var(--accent)]" />
              <span className="text-sm">
                <span className="block font-semibold">{m.label}</span>
                <span className="text-muted">{m.hint}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <FormMessage state={state} />
      <div className="flex items-center gap-3">
        <SubmitButton pendingText="Saving…" className="btn-outline">
          Save
        </SubmitButton>
        <span className="text-sm text-muted" role="status">
          {saved ? "Saved." : "Changes appear in the public log."}
        </span>
      </div>
    </form>
  );
}
