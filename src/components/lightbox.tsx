"use client";

/**
 * Full-screen photo viewer.
 *
 * Built on what browsers already do well: <dialog> gives us the focus trap,
 * Escape, and Android's back gesture; a scroll-snap row gives us swiping and
 * pinch-zoom with native physics. The only custom gesture is double-tap to
 * like, because of course.
 */
import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { ChevronLeft, ChevronRight, ExternalLink, Heart, MessageCircle, X } from "lucide-react";
import { compactNumber } from "@/lib/time";
import type { MediaView } from "@/server/views";
import { usePostToggles, type TogglePost } from "./post-toggles";

export type PhotoPost = TogglePost & {
  author: { username: string; displayName: string };
  hideCounts: boolean;
};

const DOUBLE_TAP_MS = 320;
const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Run `update` so that the image `from` appears to become the image `to`. Just updates where that isn't supported. */
export function morph(from: HTMLElement | null, update: () => void, to: () => HTMLElement | null) {
  if (!from || !document.startViewTransition || reducedMotion()) return update();
  from.style.viewTransitionName = "photo";
  const transition = document.startViewTransition(() => {
    from.style.viewTransitionName = "";
    flushSync(update);
    const target = to();
    if (target) target.style.viewTransitionName = "photo";
  });
  const tidy = () => {
    const target = to();
    if (target) target.style.viewTransitionName = "";
  };
  transition.finished.then(tidy, tidy);
}

export function Lightbox({ media, start, post, onClose }: { media: MediaView[]; start: number; post: PhotoPost; onClose: (index: number) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const lastTap = useRef({ at: 0, index: -1 });
  const [index, setIndex] = useState(start);
  const [burst, setBurst] = useState(0);
  const state = usePostToggles(post);
  const current = media[index];
  const many = media.length > 1;

  const opener = useRef<Element | null>(null);
  useLayoutEffect(() => {
    const d = dialog.current!;
    opener.current ??= document.activeElement;
    if (!d.open) d.showModal();
    const t = track.current!;
    t.scrollLeft = start * t.clientWidth;
    return () => {
      // Close before focusing: everything outside an open modal is inert and can't take focus.
      d.close();
      (opener.current as HTMLElement | null)?.focus({ preventScroll: true });
    };
  }, [start]);

  // Turning the phone changes the width of a page: stay on the same photo.
  useEffect(() => {
    const t = track.current!;
    let width = t.clientWidth;
    const ro = new ResizeObserver(() => {
      if (t.clientWidth === width) return;
      width = t.clientWidth;
      t.scrollLeft = index * width;
    });
    ro.observe(t);
    return () => ro.disconnect();
  }, [index]);

  const go = (to: number) => {
    const t = track.current!;
    if (to < 0 || to >= media.length) return;
    t.scrollTo({ left: to * t.clientWidth, behavior: reducedMotion() ? "auto" : "smooth" });
  };

  function tap(i: number) {
    const now = Date.now();
    const double = lastTap.current.index === i && now - lastTap.current.at < DOUBLE_TAP_MS;
    lastTap.current = { at: double ? 0 : now, index: i };
    if (!double || !state.requireSignIn()) return;
    // Double-tap only ever likes. Taking it back is a deliberate tap on the heart.
    setBurst((n) => n + 1);
    state.set("liked", true);
  }

  // The link may point at the page we're already on, which wouldn't unmount us.
  const leave = () => dialog.current?.close();

  const round = "grid size-11 place-items-center rounded-full bg-white/10 text-white backdrop-blur transition-colors hover:bg-white/20";

  return createPortal(
    <dialog
      ref={dialog}
      aria-label={`Photos by ${post.author.displayName}`}
      className="lightbox m-0 h-dvh max-h-none w-dvw max-w-none bg-[#0b0a0e] p-0 text-white backdrop:bg-transparent"
      onCancel={(e) => {
        e.preventDefault();
        onClose(index);
      }}
      onClose={() => {
        // Fires a moment late, so make sure it's this dialog and it really is shut.
        if (dialog.current && !dialog.current.open) onClose(index);
      }}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight") go(index + 1);
        else if (e.key === "ArrowLeft") go(index - 1);
        else return;
        e.preventDefault();
      }}
    >
      <div className="flex h-full flex-col">
        <div className="flex items-center justify-between gap-3 p-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
          <button type="button" onClick={() => onClose(index)} className={round} aria-label="Close">
            <X size={22} />
          </button>
          {many ? (
            <span className="text-sm font-semibold tabular-nums text-white/80" aria-live="polite">
              {index + 1} / {media.length}
            </span>
          ) : null}
          <a href={current.url} target="_blank" rel="noopener" className={round} aria-label="Open image in a new tab" title="Open image in a new tab">
            <ExternalLink size={19} />
          </a>
        </div>

        <div className="relative min-h-0 flex-1">
          <div
            ref={track}
            onScroll={(e) => {
              const t = e.currentTarget;
              setIndex(Math.min(media.length - 1, Math.max(0, Math.round(t.scrollLeft / t.clientWidth))));
            }}
            className="no-scrollbar flex h-full snap-x snap-mandatory overflow-x-auto overscroll-contain"
          >
            {media.map((m, i) => (
              <div
                key={m.id}
                data-current={i === index ? "" : undefined}
                className="flex h-full w-full shrink-0 snap-center snap-always items-center justify-center sm:px-20"
                onClick={(e) => e.target === e.currentTarget && onClose(index)}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={m.url}
                  alt={m.alt}
                  width={m.width}
                  height={m.height}
                  decoding="sync"
                  draggable={false}
                  onClick={() => tap(i)}
                  className="h-auto max-h-full w-auto max-w-full touch-manipulation select-none object-contain"
                />
              </div>
            ))}
          </div>
          {burst ? (
            <span key={burst} aria-hidden className="pointer-events-none absolute inset-0 grid animate-[burst_.8s_ease-out_forwards] place-items-center">
              <Heart size={112} fill="currentColor" className="text-like drop-shadow-lg" />
            </span>
          ) : null}
          {index > 0 ? (
            <button type="button" onClick={() => go(index - 1)} className={`${round} absolute left-4 top-1/2 -translate-y-1/2 max-sm:hidden`} aria-label="Previous photo">
              <ChevronLeft size={24} />
            </button>
          ) : null}
          {index < media.length - 1 ? (
            <button type="button" onClick={() => go(index + 1)} className={`${round} absolute right-4 top-1/2 -translate-y-1/2 max-sm:hidden`} aria-label="Next photo">
              <ChevronRight size={24} />
            </button>
          ) : null}
        </div>

        <div className="mx-auto w-full max-w-2xl px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {current.alt ? (
            <p className="mb-3 max-h-24 overflow-y-auto text-[15px] leading-snug text-white/85">
              <span className="mr-2 rounded bg-white/15 px-1.5 py-0.5 align-[1px] text-[10px] font-bold tracking-wide">ALT</span>
              {current.alt}
            </p>
          ) : null}
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Link href={`/@${post.author.username}`} onClick={leave} className="mr-auto min-w-0 truncate hover:underline">
              {post.author.displayName} <span className="font-normal text-white/60">@{post.author.username}</span>
            </Link>
            <button
              type="button"
              data-action="like"
              onClick={() => state.set("liked", !state.liked)}
              aria-label={state.liked ? "Unlike" : "Like"}
              aria-pressed={state.liked}
              className={`flex h-11 items-center gap-2 rounded-full px-3 transition-colors hover:bg-white/10 ${state.liked ? "text-like" : ""}`}
            >
              <Heart size={22} fill={state.liked ? "currentColor" : "none"} className={state.liked ? "animate-[pop_.25s_ease-out]" : ""} />
              {!post.hideCounts && state.likes > 0 ? <span className="tabular-nums">{compactNumber(state.likes)}</span> : null}
            </button>
            <Link href={`/p/${post.postId}`} onClick={leave} aria-label="Open the post" className="flex h-11 items-center gap-2 rounded-full px-3 hover:bg-white/10">
              <MessageCircle size={22} /> <span className="max-sm:hidden">Open post</span>
            </Link>
          </div>
        </div>
      </div>
    </dialog>,
    document.body,
  );
}
