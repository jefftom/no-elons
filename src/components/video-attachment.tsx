"use client";

import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Captions, Plus, Upload, X } from "lucide-react";
import { clock, parseCaptions, timeCaptions, type CaptionLine } from "@/lib/captions";
import { LIMITS } from "@/lib/limits";
import type { VideoDraft } from "./use-video-upload";
import { takeOver, useCaptionsFile } from "./video-player";

type Props = {
  draft: VideoDraft;
  alt: string;
  onAlt: (alt: string) => void;
  lines: CaptionLine[];
  onLines: (lines: CaptionLine[]) => void;
  onRemove: () => void;
};

function status({ phase, progress, ahead }: VideoDraft): string {
  if (phase === "sending") return progress < 100 ? `Sending… ${progress}%` : "Checking it…";
  if (ahead) return ahead === 1 ? "Waiting for one other video…" : `Waiting for ${ahead} other videos…`;
  return `Getting it ready… ${progress}%`;
}

/** The video in the composer: how it's getting on, then what others will see, its description and its captions. */
export function VideoAttachment({ draft, alt, onAlt, lines, onLines, onRemove }: Props) {
  const player = useRef<HTMLVideoElement>(null);
  const captionFile = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [now, setNow] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const { phase, video, problem } = draft;
  const captions = useCaptionsFile(timeCaptions(lines));

  function addLine() {
    player.current?.pause();
    const at = Math.round((player.current?.currentTime ?? 0) * 1000);
    setNote(null);
    // Drawn at once, because phones only open the keyboard in direct answer to a tap.
    // If a line starts here already, that's the one to change.
    if (!lines.some((l) => l.from === at)) flushSync(() => onLines([...lines, { from: at, text: "" }].sort((a, b) => a.from - b.from)));
    list.current?.querySelector<HTMLInputElement>(`[data-line="${at}"]`)?.focus();
  }

  async function readFile(file: File | undefined) {
    if (!file || !video) return;
    const found = file.size < 200_000 ? parseCaptions(await file.text()).filter((c) => c.from < video.ms) : [];
    setNote(found.length ? null : "There were no captions we could read in that file. It should be an .srt or .vtt.");
    if (found.length) onLines(found.slice(0, LIMITS.captionLines).map((c) => ({ ...c, text: c.text.slice(0, LIMITS.captionChars) })));
  }

  return (
    <div className="mt-2 overflow-hidden rounded-2xl border border-line bg-surface-2">
      <div className="relative bg-black">
        {video ? (
          <video
            ref={player}
            src={video.url}
            poster={video.coverUrl}
            controls
            playsInline
            preload="metadata"
            aria-label="Your video, as others will see it"
            className="max-h-[420px] w-full object-contain"
            onPlay={(e) => takeOver(e.currentTarget)}
            onTimeUpdate={(e) => setNow(e.currentTarget.currentTime * 1000)}
            onSeeked={(e) => setNow(e.currentTarget.currentTime * 1000)}
          >
            {captions ? <track key={captions} kind="captions" label="Captions" src={captions} default /> : null}
          </video>
        ) : phase === "failed" ? (
          <p role="alert" className="px-6 py-14 text-center text-[15px] font-semibold text-white">
            {problem ?? "That didn’t work. Try again."}
          </p>
        ) : (
          <>
            {/* Not every browser can show the original. Then it's only black. */}
            <video src={draft.localUrl} muted playsInline preload="metadata" aria-hidden tabIndex={-1} className="h-60 w-full object-contain opacity-40" />
            <div className="absolute inset-0 grid place-content-center gap-3 px-6 text-center text-white">
              <p aria-live="polite" className="text-[15px] font-semibold tabular-nums">
                {status(draft)}
              </p>
              <div role="progressbar" aria-label="Your video" aria-valuenow={draft.progress} aria-valuemin={0} aria-valuemax={100} className="h-1.5 w-56 overflow-hidden rounded-full bg-white/25">
                <div className="h-full rounded-full bg-white transition-[width] duration-500" style={{ width: `${Math.max(3, draft.progress)}%` }} />
              </div>
            </div>
          </>
        )}
        <button type="button" onClick={onRemove} className="absolute right-2 top-2 grid size-8 place-items-center rounded-full bg-black/70 text-white backdrop-blur hover:bg-black/85" aria-label="Remove video">
          <X size={16} />
        </button>
      </div>

      {phase === "failed" ? null : (
        <input
          value={alt}
          onChange={(e) => onAlt(e.target.value)}
          maxLength={LIMITS.altTextChars}
          placeholder="Describe this video (alt text)"
          className="w-full border-t border-line bg-transparent px-3 py-2 text-sm outline-none placeholder:text-muted"
          aria-label="Alt text for the video"
        />
      )}

      {video?.sound ? (
        <div className="border-t border-line px-3 py-2">
          <p className="flex items-center gap-1.5 text-sm font-semibold">
            <Captions size={16} /> Captions
          </p>
          <p className="mt-0.5 text-sm text-muted">Write what’s said, so people can follow without sound. Pause where someone starts talking, then add a line.</p>
          {lines.length ? (
            <ul ref={list} className="mt-2 flex max-h-60 flex-col gap-1.5 overflow-y-auto">
              {lines.map((l) => (
                <li key={l.from} className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (player.current) player.current.currentTime = l.from / 1000;
                    }}
                    className="w-12 shrink-0 rounded-md bg-surface-3 py-1 text-xs font-bold tabular-nums hover:text-accent"
                    aria-label={`Go to ${clock(l.from)}`}
                  >
                    {clock(l.from)}
                  </button>
                  <input
                    data-line={l.from}
                    value={l.text}
                    dir="auto"
                    onChange={(e) => onLines(lines.map((x) => (x === l ? { ...x, text: e.target.value } : x)))}
                    onKeyDown={(e) => {
                      // Enter would post. Here it means "that's this line done".
                      if (e.key !== "Enter" || e.metaKey || e.ctrlKey) return;
                      e.preventDefault();
                      player.current?.play().catch(() => {});
                    }}
                    maxLength={LIMITS.captionChars}
                    placeholder="What’s said here"
                    aria-label={`Caption at ${clock(l.from)}`}
                    className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-2.5 py-1 text-sm outline-none focus:border-accent"
                  />
                  <button type="button" onClick={() => onLines(lines.filter((x) => x !== l))} className="shrink-0 rounded-full p-1 text-muted hover:text-ink" aria-label={`Remove the caption at ${clock(l.from)}`}>
                    <X size={14} />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" onClick={addLine} disabled={lines.length >= LIMITS.captionLines} className="btn-outline px-3 py-1 text-sm">
              <Plus size={14} /> Add a line at {clock(now)}
            </button>
            <button type="button" onClick={() => captionFile.current?.click()} className="btn-outline px-3 py-1 text-sm">
              <Upload size={14} /> Use a file
            </button>
            <input
              ref={captionFile}
              type="file"
              accept=".srt,.vtt,text/vtt"
              hidden
              aria-label="Caption file"
              onChange={(e) => {
                void readFile(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </div>
          {note ? (
            <p role="alert" className="mt-2 text-sm font-medium text-danger">
              {note}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
