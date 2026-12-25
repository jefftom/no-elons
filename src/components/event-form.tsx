"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import { ImagePlus, X } from "lucide-react";
import { createEventAction, editEventAction } from "@/app/actions/events";
import { wallClock } from "@/lib/events";
import { LIMITS } from "@/lib/limits";
import type { EventInput } from "@/lib/validation";
import { useIsLocal } from "./relative-time";
import { FormMessage } from "./submit-button";

type Values = EventInput & { body: string };
type Photo = { file: File; url: string; alt: string };

const EMPTY: Values = { title: "", place: "", start: "", end: "", timeZone: "", body: "" };

/** Every time zone this browser knows, with the ones we need even if it doesn't list them. */
function useTimeZones(also: string): { zones: string[]; mine: string } {
  const local = useIsLocal();
  return useMemo(() => {
    if (!local) return { zones: also ? [also] : [], mine: also };
    const mine = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return { zones: [...new Set([...Intl.supportedValuesOf("timeZone"), "UTC", mine, ...(also ? [also] : [])])].sort(), mine };
  }, [local, also]);
}

function Field({ id, label, optional, children }: { id: string; label: string; optional?: boolean; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="label">
        {label}
        {optional ? <span className="font-normal text-muted"> (optional)</span> : null}
      </label>
      {children}
    </div>
  );
}

type Props = { clubId: string; edit?: undefined } | { clubId?: undefined; edit: { postId: string; values: Values; others: number } };

/** Make an event in a club, or change one. */
export function EventForm({ clubId, edit }: Props) {
  const router = useRouter();
  const [values, setValues] = useState(edit?.values ?? EMPTY);
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const { zones, mine } = useTimeZones(values.timeZone);
  const timeZone = values.timeZone || mine;
  const now = useIsLocal() && timeZone ? wallClock(new Date(), timeZone) : undefined;

  useEffect(() => () => void (photo && URL.revokeObjectURL(photo.url)), [photo?.url]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (key: keyof Values, value: string) => setValues((v) => ({ ...v, [key]: value }));
  const bind = (key: keyof Values) => ({ id: key, name: key, value: values[key], onChange: (e: { target: { value: string } }) => set(key, e.target.value) });

  function choosePhoto(file: File | undefined) {
    if (!file) return;
    if (file.size > LIMITS.mediaBytes) return setError(`That photo is over ${LIMITS.mediaBytes / 1024 / 1024} MB.`);
    setError(null);
    setPhoto({ file, url: URL.createObjectURL(file), alt: "" });
  }

  function submit() {
    setError(null);
    const fd = new FormData();
    for (const [key, value] of Object.entries({ ...values, timeZone })) fd.set(key, value);
    if (edit) fd.set("postId", edit.postId);
    else fd.set("clubId", clubId);
    if (photo) {
      fd.set("media", photo.file);
      fd.set("alt", photo.alt);
    }
    startTransition(async () => {
      const res = await (edit ? editEventAction : createEventAction)(fd).catch(() => ({ ok: false as const, error: "That didn't go through. Check your connection and try again." }));
      if (!res.ok) return setError(res.error);
      router.replace(`/p/${res.postId}`);
    });
  }

  return (
    <form
      className="flex flex-col gap-5 p-4"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <Field id="title" label="What’s happening">
        <input {...bind("title")} dir="auto" required maxLength={LIMITS.eventTitleChars} className="input" placeholder="Sunrise walk" autoComplete="off" />
      </Field>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field id="start" label="Starts">
          <input {...bind("start")} type="datetime-local" required min={edit ? undefined : now} className="input min-w-0 appearance-none" />
        </Field>
        <Field id="end" label="Ends" optional>
          <input {...bind("end")} type="datetime-local" min={values.start || now} className="input min-w-0 appearance-none" />
        </Field>
      </div>
      <Field id="timeZone" label="Time zone">
        <select {...bind("timeZone")} value={timeZone} className="input">
          {zones.map((z) => (
            <option key={z} value={z}>
              {z.replaceAll("_", " ")}
            </option>
          ))}
        </select>
        <p className="mt-1 text-sm text-muted">People elsewhere see it in their own time too.</p>
      </Field>
      <Field id="place" label="Where">
        <input {...bind("place")} dir="auto" required maxLength={LIMITS.eventPlaceChars} className="input" placeholder="The bandstand in Riverside Park, or “Online”" autoComplete="off" />
        <p className="mt-1 text-sm text-muted">Everyone can see this, even outside the club. Keep a home address out of it.</p>
      </Field>
      <Field id="body" label="What to know" optional>
        <textarea {...bind("body")} dir="auto" rows={5} maxLength={LIMITS.postChars} className="input resize-y" placeholder="What to bring, who it’s for, where to find you." />
      </Field>
      {edit ? null : photo ? (
        <div className="overflow-hidden rounded-2xl border border-line bg-surface-2">
          <div className="relative">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={photo.url} alt="" className="max-h-[420px] w-full object-cover" />
            <button type="button" onClick={() => setPhoto(null)} aria-label="Remove photo" className="absolute right-2 top-2 grid size-8 place-items-center rounded-full bg-black/70 text-white backdrop-blur hover:bg-black/85">
              <X size={16} />
            </button>
          </div>
          <input
            value={photo.alt}
            onChange={(e) => setPhoto({ ...photo, alt: e.target.value })}
            maxLength={LIMITS.altTextChars}
            placeholder="Describe this image (alt text)"
            aria-label="Alt text"
            className="w-full border-t border-line bg-transparent px-3 py-2 text-sm outline-none placeholder:text-muted"
          />
        </div>
      ) : (
        <label className="btn-outline cursor-pointer self-start focus-within:border-accent">
          <ImagePlus size={16} /> Add a photo
          <input type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" className="sr-only" onChange={(e) => choosePhoto(e.target.files?.[0])} />
        </label>
      )}
      <p className="text-sm text-muted">
        {edit
          ? `${edit.others ? "If you change the name, time or place, everyone who’s going is told. " : ""}What it said before stays in its public history.`
          : "Anyone in the club can say they’re going. Only members can see who."}
      </p>
      <FormMessage state={error ? { ok: false, error } : undefined} />
      <div className="flex justify-end">
        <button type="submit" disabled={pending} className="btn-primary">
          {pending ? "Saving…" : edit ? "Save changes" : "Make the event"}
        </button>
      </div>
    </form>
  );
}
