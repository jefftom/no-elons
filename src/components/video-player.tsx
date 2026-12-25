"use client";

import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Play, VolumeX } from "lucide-react";
import { clock, toVtt, type Caption } from "@/lib/captions";
import type { MediaView } from "@/server/views";

/** The one that's playing. Starting another stops it: two at once is just noise. */
let playing: HTMLVideoElement | null = null;

export function takeOver(video: HTMLVideoElement) {
  if (playing !== video) playing?.pause();
  playing = video;
}

/** Captions as a file the browser can read, without asking our server for one. */
export function useCaptionsFile(captions: Caption[]): string | null {
  const [url, setUrl] = useState<string | null>(null);
  const text = captions.length ? toVtt(captions) : "";
  useEffect(() => {
    if (!text) return;
    const made = URL.createObjectURL(new Blob([text], { type: "text/vtt" }));
    setUrl(made);
    return () => {
      URL.revokeObjectURL(made);
      setUrl(null);
    };
  }, [text]);
  return url;
}

/**
 * A video in a post. It waits behind its cover until someone presses play, so
 * nothing moves, makes a sound or uses data unasked. It stops when it's
 * scrolled away.
 */
export function VideoPlayer({ media }: { media: MediaView & { video: NonNullable<MediaView["video"]> } }) {
  const { video, alt, width, height, color } = media;
  const [started, setStarted] = useState(false);
  const [broken, setBroken] = useState(false);
  const player = useRef<HTMLVideoElement>(null);
  const captions = useCaptionsFile(video.captions);
  const ratio = width / height;

  useEffect(() => {
    const el = player.current;
    if (!started || !el) return;
    const seen = new IntersectionObserver(([entry]) => entry.intersectionRatio < 0.25 && el.pause(), { threshold: [0, 0.25] });
    seen.observe(el);
    return () => {
      seen.disconnect();
      if (playing === el) playing = null;
    };
  }, [started]);

  function start() {
    setBroken(false);
    // Drawn before play() is called: phones only allow sound in direct answer to a tap.
    flushSync(() => setStarted(true));
    player.current?.focus();
    player.current?.play().catch(() => {});
  }

  return (
    <div
      className="pointer-events-auto relative mt-3 overflow-hidden rounded-2xl border border-line"
      // The whole picture, whatever its shape. Tall ones get narrower instead of filling the page.
      style={{ aspectRatio: ratio, maxWidth: `min(100%, calc(min(560px, 70svh) * ${ratio}))`, backgroundColor: color }}
    >
      {started ? (
        <video
          ref={player}
          src={video.url}
          poster={media.url}
          controls
          playsInline
          preload="auto"
          aria-label={alt || "Video"}
          className="absolute inset-0 size-full bg-black object-contain"
          onPlay={(e) => takeOver(e.currentTarget)}
          onError={() => {
            setStarted(false);
            setBroken(true);
          }}
        >
          {captions ? <track key={captions} kind="captions" label="Captions" src={captions} default /> : null}
        </video>
      ) : (
        <button type="button" data-video={media.id} onClick={start} className="group absolute inset-0 block size-full cursor-pointer" aria-label={`Play video, ${clock(video.ms)}${alt ? `: ${alt}` : ""}`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={media.url} alt="" width={width} height={height} loading="lazy" decoding="async" className="size-full object-cover" />
          <span className="absolute left-1/2 top-1/2 grid size-16 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-black/60 text-white backdrop-blur-sm transition group-hover:scale-105 group-hover:bg-black/75">
            <Play size={28} fill="currentColor" className="ml-1" />
          </span>
          <span className="absolute bottom-2 left-2 flex items-center gap-1 text-[11px] font-bold text-white">
            <span className="rounded-md bg-black/70 px-1.5 py-0.5 tabular-nums">{clock(video.ms)}</span>
            {video.captions.length ? <span title="Has captions" className="rounded-md bg-black/70 px-1.5 py-0.5">CC</span> : null}
            {video.sound ? null : (
              <span title="No sound" className="rounded-md bg-black/70 p-1">
                <VolumeX size={12} />
              </span>
            )}
          </span>
          {broken ? <span className="absolute inset-x-2 top-2 rounded-lg bg-black/75 px-3 py-2 text-sm font-semibold text-white">This video isn&apos;t loading. Press play to try again.</span> : null}
        </button>
      )}
      {broken ? <span role="alert" className="sr-only">This video isn&apos;t loading. Press play to try again.</span> : null}
    </div>
  );
}
