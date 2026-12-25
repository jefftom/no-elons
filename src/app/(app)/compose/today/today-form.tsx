"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { ImagePlus, TriangleAlert, X } from "lucide-react";
import { addTodayAction } from "@/app/actions/today";
import { TodayCard } from "@/components/today/card";
import { LIMITS } from "@/lib/limits";
import { charCount } from "@/lib/text";
import { paperBackground, PAPERS, type Paper } from "@/lib/today";

export function TodayForm() {
  const [body, setBody] = useState("");
  const [paper, setPaper] = useState<Paper>("coral");
  const [photo, setPhoto] = useState<{ file: File; url: string } | null>(null);
  const [alt, setAlt] = useState("");
  const [warning, setWarning] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => () => void (photo && URL.revokeObjectURL(photo.url)), [photo]);

  const text = body.trim();
  const left = LIMITS.todayChars - charCount(text);
  const tooManyLines = text.split("\n").length > LIMITS.todayLines;
  const canAdd = !pending && left >= 0 && !tooManyLines && (!!text || !!photo);

  function choose(file: File | undefined) {
    setError(null);
    if (!file) return;
    if (!file.type.startsWith("image/")) return setError("That isn't a photo.");
    if (file.size > LIMITS.mediaBytes) return setError(`${file.name} is over ${LIMITS.mediaBytes / 1024 / 1024} MB.`);
    setPhoto({ file, url: URL.createObjectURL(file) });
  }

  function submit() {
    if (!canAdd) return;
    setError(null);
    const fd = new FormData();
    fd.set("body", body);
    fd.set("paper", paper);
    if (warning) fd.set("contentWarning", warning);
    if (photo) {
      fd.set("photo", photo.file);
      fd.set("alt", alt);
    }
    startTransition(async () => {
      // It goes Home by itself when it works.
      const res = await addTodayAction(fd);
      if (res && !res.ok) setError(res.error);
    });
  }

  return (
    <form
      className="flex flex-col gap-5 p-4 sm:flex-row"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div className="mx-auto aspect-[9/16] w-40 shrink-0 self-start overflow-hidden rounded-2xl shadow-card sm:w-60" aria-label="Preview" role="group">
        <TodayCard item={{ body: text, paper, photo: photo ? { url: photo.url, alt, color: "#2a2832" } : null }} placeholder="Say something, or add a photo" />
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-4">
        <div>
          <label htmlFor="today-body" className="label">
            {photo ? "Caption" : "Words"} {photo ? <span className="font-normal text-muted">(optional)</span> : null}
          </label>
          <textarea
            id="today-body"
            dir="auto"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            onPaste={(e) => {
              if (!e.clipboardData.files.length) return;
              e.preventDefault();
              choose(e.clipboardData.files[0]);
            }}
            rows={4}
            className="input resize-none"
            aria-describedby="today-left"
          />
          <p id="today-left" className={`mt-1 text-right text-[13px] tabular-nums ${left < 0 || tooManyLines ? "font-semibold text-danger" : "text-muted"}`}>
            {tooManyLines ? `Up to ${LIMITS.todayLines} lines` : left}
          </p>
        </div>

        {photo ? (
          <div>
            <label htmlFor="today-alt" className="label">
              Describe the photo <span className="font-normal text-muted">(for people who can’t see it)</span>
            </label>
            <input id="today-alt" dir="auto" value={alt} onChange={(e) => setAlt(e.target.value)} maxLength={LIMITS.altTextChars} className="input" />
          </div>
        ) : (
          <fieldset>
            <legend className="label">Colour</legend>
            <div className="flex flex-wrap gap-2.5">
              {PAPERS.map((p) => (
                <label key={p} className="relative size-10 cursor-pointer rounded-full has-[:checked]:ring-2 has-[:checked]:ring-ink has-[:checked]:ring-offset-2 has-[:checked]:ring-offset-bg has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-4 has-[:focus-visible]:outline-accent" style={{ background: paperBackground(p) }}>
                  <input type="radio" name="paper" value={p} checked={paper === p} onChange={() => setPaper(p)} className="absolute inset-0 cursor-pointer opacity-0" aria-label={p} />
                </label>
              ))}
            </div>
          </fieldset>
        )}

        {warning !== null ? (
          <div className="flex items-center gap-2 rounded-xl border border-warn/40 bg-warn/10 px-3 py-2">
            <TriangleAlert size={16} className="shrink-0 text-warn" />
            <input
              value={warning}
              onChange={(e) => setWarning(e.target.value)}
              maxLength={LIMITS.contentWarningChars}
              autoFocus
              dir="auto"
              placeholder="What to warn people about"
              className="w-full min-w-0 bg-transparent text-sm font-semibold outline-none placeholder:font-normal placeholder:text-muted"
              aria-label="Content warning"
            />
            <button type="button" onClick={() => setWarning(null)} className="text-muted hover:text-ink" aria-label="Remove content warning">
              <X size={16} />
            </button>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInput}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
            hidden
            onChange={(e) => {
              choose(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
          <button type="button" onClick={() => fileInput.current?.click()} className="btn-outline">
            <ImagePlus size={17} className="text-accent" /> {photo ? "Change photo" : "Add a photo"}
          </button>
          {photo ? (
            <button type="button" onClick={() => setPhoto(null)} className="btn-ghost text-muted">
              Remove it
            </button>
          ) : null}
          {warning === null ? (
            <button type="button" onClick={() => setWarning("")} className="btn-ghost text-muted">
              <TriangleAlert size={16} /> Content warning
            </button>
          ) : null}
        </div>

        {error ? (
          <p role="alert" className="text-sm font-medium text-danger">
            {error}
          </p>
        ) : null}

        <button type="submit" disabled={!canAdd} className="btn-primary h-11 px-6 sm:self-start">
          {pending ? "Adding…" : "Add to Today"}
        </button>

        <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-muted">
          <li>Anyone signed in to NoElons can see it, from your profile or their Home. Then it’s gone, and we erase it.</li>
          <li>Nobody’s told who looked, not even you. We don’t keep track.</li>
          <li>If someone reports it, moderators can hold on to it longer.</li>
        </ul>
      </div>
    </form>
  );
}
