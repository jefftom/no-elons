"use client";

import { useActionState, useState } from "react";
import { createClubAction, updateClubAction } from "@/app/actions/clubs";
import { FormMessage, SubmitButton } from "@/components/submit-button";
import { suggestHandle } from "@/lib/clubs";
import { LIMITS } from "@/lib/limits";

type Values = { name: string; about: string; rules: string };

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="label">
        {label}
      </label>
      {children}
      {hint ? <p className="mt-1 text-sm text-muted">{hint}</p> : null}
    </div>
  );
}

/** Controlled, so what you typed is still there if the server says no. */
function useValues(start: Values) {
  const [values, setValues] = useState(start);
  const bind = (key: keyof Values) => ({ id: key, name: key, dir: "auto" as const, value: values[key], onChange: (e: { target: { value: string } }) => setValues((v) => ({ ...v, [key]: e.target.value })) });
  return { values, bind };
}

function Words({ bind }: { bind: ReturnType<typeof useValues>["bind"] }) {
  return (
    <>
      <Field id="about" label="What it's about">
        <textarea {...bind("about")} rows={3} maxLength={LIMITS.clubAboutChars} className="input resize-y" placeholder="Bread, starters, and what went wrong with yours." />
      </Field>
      <Field id="rules" label="Club rules (optional)" hint="On top of the NoElons rules, which apply everywhere.">
        <textarea {...bind("rules")} rows={4} maxLength={LIMITS.clubRulesChars} className="input resize-y" placeholder={"Be kind to beginners.\nPost the recipe if you post the photo."} />
      </Field>
    </>
  );
}

export function NewClubForm() {
  const [state, action] = useActionState(createClubAction, { ok: true });
  const { values, bind } = useValues({ name: "", about: "", rules: "" });
  // Follows the name until you change it yourself.
  const [handle, setHandle] = useState<string | null>(null);
  return (
    <form action={action} className="flex flex-col gap-5 p-4">
      <Field id="name" label="Name">
        <input {...bind("name")} required maxLength={LIMITS.clubNameChars} className="input" placeholder="Sourdough Club" autoComplete="off" />
      </Field>
      <Field id="handle" label="Address" hint="Letters, numbers and underscores. This can't be changed later.">
        <div className="input flex items-center gap-0.5 focus-within:border-accent">
          <span className="shrink-0 text-muted">/clubs/</span>
          <input
            id="handle"
            name="handle"
            value={handle ?? suggestHandle(values.name)}
            onChange={(e) => setHandle(e.target.value.toLowerCase())}
            required
            minLength={3}
            maxLength={30}
            pattern="[a-z0-9_]+"
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            className="min-w-0 flex-1 bg-transparent outline-none"
          />
        </div>
      </Field>
      <Words bind={bind} />
      <p className="text-sm text-muted">Anyone can read a club. Only its members can post in it, and you decide who the mods are.</p>
      <FormMessage state={state} />
      <div className="flex justify-end">
        <SubmitButton pendingText="Starting…">Start the club</SubmitButton>
      </div>
    </form>
  );
}

export function EditClubForm({ club }: { club: Values & { id: string } }) {
  const [state, action] = useActionState(updateClubAction, { ok: true });
  const { values, bind } = useValues({ name: club.name, about: club.about, rules: club.rules });
  const changed = values.name !== club.name || values.about !== club.about || values.rules !== club.rules;
  return (
    <form action={action} className="flex flex-col gap-5 border-b border-line p-4">
      <input type="hidden" name="clubId" value={club.id} />
      <Field id="name" label="Name">
        <input {...bind("name")} required maxLength={LIMITS.clubNameChars} className="input" autoComplete="off" />
      </Field>
      <Words bind={bind} />
      <FormMessage state={state} />
      <div className="flex items-center justify-end gap-3">
        <span role="status" className="text-sm font-semibold text-repost">
          {state.ok && state.saved && !changed ? "Saved ✓" : ""}
        </span>
        <SubmitButton pendingText="Saving…">Save</SubmitButton>
      </div>
    </form>
  );
}
