"use client";

/** What's drawn over one video in Watch: who posted it, what they said, and the buttons. */
import Link from "next/link";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { Bookmark, Heart, MessageCircle, Play, RotateCcw, Share, TriangleAlert, VolumeX } from "lucide-react";
import { clock } from "@/lib/captions";
import { compactNumber } from "@/lib/time";
import type { MediaView, PostView } from "@/server/views";
import { Avatar } from "../avatar";
import { PostBody } from "../post-body";
import { usePostToggles } from "../post-toggles";
import { RelativeTime } from "../relative-time";

export type Video = MediaView & { video: NonNullable<MediaView["video"]> };
export const videoOf = (post: PostView): Video | undefined => post.media.find((m): m is Video => !!m.video);

type Props = {
  post: PostView;
  media: Video;
  /** The player that's showing it (see Players in viewer.tsx). Null while it's covered. */
  player: () => HTMLVideoElement | null;
  viewerId: string | null;
  hideCounts: boolean;
  /** The one on screen. The others wait. */
  current: boolean;
  /** Play as soon as it's on screen. Off for people who asked for less motion or to save data. */
  autoplay: boolean;
  sound: boolean;
  captionsOn: boolean;
  /** Behind its content warning. */
  covered: boolean;
  onUncover: () => void;
  onSound: () => void;
  /** The browser won't play this with sound until they've touched the page. */
  onRefused: () => void;
};

const DOUBLE_TAP_MS = 300;
const shadow = "[text-shadow:0_1px_3px_rgb(0_0_0/0.7)]";

/**
 * How big a video is drawn. Phones give it the whole screen, either way up. Anywhere bigger
 * it's as wide as the video needs, with room for the words on a tall one.
 */
export function Frame({ media, className = "", children }: { media: { width: number; height: number }; className?: string; children: React.ReactNode }) {
  const ratio = Math.max(9 / 16, media.width / media.height);
  return (
    <div
      className={`relative h-full w-full overflow-hidden roomy:aspect-[var(--ratio)] roomy:h-auto roomy:w-[min(100%-9rem,calc((100dvh-2.5rem)*var(--ratio)))] roomy:rounded-3xl ${className}`}
      style={{ "--ratio": ratio } as React.CSSProperties}
    >
      {children}
    </div>
  );
}

export function Clip({ post, media, player, viewerId, hideCounts, current, autoplay, sound, captionsOn, covered, onUncover, onSound, onRefused }: Props) {
  const { video, alt } = media;
  const [state, setState] = useState<"waiting" | "playing" | "paused" | "ended" | "broken">("waiting");
  const toggles = usePostToggles({ postId: post.id, viewerId, viewerState: post.viewer, counts: post.counts });
  const [burst, setBurst] = useState(0);
  const lastTap = useRef(0);

  /** Starts it, quietly if the browser insists. */
  function play() {
    const el = player();
    if (!el) return;
    el.muted = !sound;
    const stay = () => setState("paused");
    el.play().catch((err: Error) => {
      if (err.name !== "NotAllowedError") return;
      if (el.muted) return stay();
      onRefused();
      el.muted = true;
      el.play().catch(stay);
    });
  }

  const listen = useEffectEvent((el: HTMLVideoElement) => {
    const on: Array<[string, () => void]> = [
      ["playing", () => setState("playing")],
      ["pause", () => setState((s) => (s === "broken" ? s : "paused"))],
      ["ended", () => setState("ended")],
      ["error", () => setState("broken")],
    ];
    for (const [name, fn] of on) el.addEventListener(name, fn);
    return () => on.forEach(([name, fn]) => el.removeEventListener(name, fn));
  });
  useEffect(() => {
    const el = player();
    if (!covered && el) return listen(el);
  }, [covered, player]);

  const arrive = useEffectEvent(() => (autoplay ? play() : setState("paused")));
  useEffect(() => {
    const el = player();
    if (!el || covered || !current) return;
    arrive();
    const hide = () => document.hidden && el.pause();
    document.addEventListener("visibilitychange", hide);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      el.pause();
    };
  }, [current, covered, player]);

  function toggle() {
    const el = player();
    if (!el) return;
    if (state === "broken") {
      setState("waiting");
      el.load();
      play();
    } else if (el.paused) play();
    else el.pause();
  }

  function tap() {
    const now = Date.now();
    const double = now - lastTap.current < DOUBLE_TAP_MS;
    lastTap.current = double ? 0 : now;
    // Both taps of a double one land here, so a like leaves it playing or paused as it was.
    toggle();
    if (!double || !toggles.requireSignIn()) return;
    setBurst((n) => n + 1);
    toggles.set("liked", true);
  }

  const stopped = state === "paused" || state === "ended" || state === "broken";

  return (
    <Frame media={media}>
      {covered ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center px-8 pb-28 text-center">
          <TriangleAlert size={32} className="text-[#fbbf24]" />
          <p className="mt-3 text-sm font-semibold text-white/75">Content warning</p>
          <p dir="auto" className="mt-1 max-w-full break-words font-display text-2xl font-extrabold">
            {post.contentWarning}
          </p>
          <button type="button" onClick={onUncover} className="btn mt-5 h-11 bg-white px-5 text-[#18141d] hover:bg-white/90">
            Show it
          </button>
        </div>
      ) : (
        <>
          {/* The picture itself is a button: tap to stop it, tap again to carry on. */}
          <button type="button" data-watch-toggle onClick={tap} aria-label={`${state === "playing" ? "Pause" : "Play"}${alt ? `: ${alt}` : ""}`} className="absolute inset-0 grid size-full cursor-pointer touch-manipulation place-items-center focus-visible:-outline-offset-4">
            {stopped ? (
              <span className="grid size-18 place-items-center rounded-full bg-black/50 backdrop-blur-sm">
                {state === "ended" ? <RotateCcw size={32} /> : <Play size={34} fill="currentColor" className="ml-1" />}
              </span>
            ) : null}
          </button>
          {state === "broken" ? (
            <p role="alert" className="pointer-events-none absolute inset-x-6 top-1/2 mt-14 text-center text-sm font-semibold">
              This video isn&apos;t loading. Press play to try again.
            </p>
          ) : null}
          {burst ? (
            <span key={burst} aria-hidden className="pointer-events-none absolute inset-0 grid animate-[burst_.8s_ease-out_forwards] place-items-center">
              <Heart size={112} fill="currentColor" className="text-like drop-shadow-lg" />
            </span>
          ) : null}
        </>
      )}

      <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-linear-to-t from-black/80 via-black/45 to-transparent pt-24">
        {covered ? null : <Captions video={video} player={player} show={captionsOn} />}
        <div className="flex items-end gap-3 px-3.5 pb-2">
          <div className={`min-w-0 flex-1 ${shadow}`}>
            {!covered && !video.sound ? (
              <p className="mb-2 inline-flex items-center gap-1.5 rounded-full bg-black/50 px-2.5 py-1 text-xs font-semibold">
                <VolumeX size={14} aria-hidden /> No sound
              </p>
            ) : !covered && !sound && current ? (
              <button type="button" onClick={onSound} className="pointer-events-auto mb-2 inline-flex h-9 items-center whitespace-nowrap gap-1.5 rounded-full bg-white px-3.5 text-sm font-bold text-[#18141d] [text-shadow:none] hover:bg-white/90">
                <VolumeX size={16} aria-hidden /> Turn on sound
              </button>
            ) : null}
            <div className="flex items-center gap-2.5">
              <Link href={`/@${post.author.username}`} className="pointer-events-auto flex min-w-0 items-center gap-2.5">
                <Avatar user={post.author} size={36} />
                <span className="min-w-0 truncate text-[15px] font-bold">{post.author.displayName}</span>
              </Link>
              <Link href={`/p/${post.id}`} className="pointer-events-auto shrink-0 text-[13px] text-white/85 hover:underline" aria-label="Open the post">
                <RelativeTime date={post.createdAt} />
              </Link>
            </div>
            <About post={post} />
            {covered ? null : <Words body={post.body} />}
          </div>
          <div className="pointer-events-auto flex flex-col items-center gap-1.5">
            <Action
              name="like"
              label={toggles.liked ? "Unlike" : "Like"}
              count={hideCounts ? 0 : toggles.likes}
              pressed={toggles.liked}
              className={toggles.liked ? "text-[#ff6b81]" : ""}
              onClick={() => toggles.set("liked", !toggles.liked)}
            >
              <Heart size={25} fill={toggles.liked ? "currentColor" : "none"} className={toggles.liked ? "animate-[pop_.25s_ease-out]" : ""} />
            </Action>
            <Link href={`/p/${post.id}#reply`} data-watch-action="reply" aria-label="Reply" title="Reply" className={round}>
              <MessageCircle size={25} />
              <Count n={hideCounts ? 0 : post.counts.replies} />
            </Link>
            <Action name="bookmark" label={toggles.bookmarked ? "Remove bookmark" : "Bookmark"} pressed={toggles.bookmarked} onClick={() => toggles.set("bookmarked", !toggles.bookmarked)}>
              <Bookmark size={24} fill={toggles.bookmarked ? "currentColor" : "none"} />
            </Action>
            <ShareButton postId={post.id} />
          </div>
        </div>
        {covered ? <div className="h-[max(0.75rem,env(safe-area-inset-bottom))]" /> : <Progress player={player} ms={video.ms} />}
      </div>
    </Frame>
  );
}

const round = "pointer-events-auto relative flex min-h-12 w-12 flex-col items-center justify-center rounded-full transition-colors hover:bg-white/15 [filter:drop-shadow(0_1px_2px_rgb(0_0_0/0.6))]";

const Count = ({ n }: { n: number }) => (n > 0 ? <span className="text-xs font-bold leading-tight tabular-nums">{compactNumber(n)}</span> : null);

function Action({ name, label, count = 0, pressed, className = "", onClick, children }: { name: string; label: string; count?: number; pressed: boolean; className?: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" data-watch-action={name} aria-label={label} title={label} aria-pressed={pressed} onClick={onClick} className={`${round} ${className}`}>
      {children}
      <Count n={count} />
    </button>
  );
}

function ShareButton({ postId }: { postId: string }) {
  const [copied, setCopied] = useState(false);
  async function share() {
    const url = `${window.location.origin}/p/${postId}`;
    try {
      if (navigator.share && window.matchMedia("(pointer: coarse)").matches) return await navigator.share({ url });
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      /* they changed their mind */
    }
  }
  return (
    <button type="button" onClick={share} aria-label="Share" title="Share" className={round}>
      <Share size={23} />
      <span role="status">{copied ? <span className="absolute right-full top-1/2 mr-1 -translate-y-1/2 whitespace-nowrap rounded-md bg-white px-2 py-1 text-xs font-semibold text-[#18141d]">Link copied</span> : null}</span>
    </button>
  );
}

/** What it belongs to, when it doesn't stand on its own. */
function About({ post }: { post: PostView }) {
  const text = post.replyTo
    ? post.replyTo.username
      ? `Replying to @${post.replyTo.username}`
      : "A reply"
    : post.quote
      ? post.quote === "unavailable"
        ? "Quoting a post"
        : `Quoting @${post.quote.author.username}`
      : null;
  if (!text) return null;
  return (
    <Link href={`/p/${post.id}`} className="pointer-events-auto mt-1 block w-fit text-[13px] font-semibold text-white/90 underline">
      {text}
    </Link>
  );
}

/** Two lines of what they wrote, and the rest if you ask. */
function Words({ body }: { body: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || open) return;
    const measure = () => setLong(el.scrollHeight > el.clientHeight + 1);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [open, body]);
  if (!body) return null;
  return (
    <div className="mt-1.5 text-[15px] leading-snug">
      <div ref={ref} tabIndex={open ? 0 : undefined} className={`[&_.link]:font-semibold [&_.link]:text-white [&_.link]:underline ${open ? "pointer-events-auto max-h-[40svh] overflow-y-auto overscroll-contain" : "line-clamp-2"}`}>
        <PostBody body={body} />
      </div>
      {long || open ? (
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="pointer-events-auto -mx-1 mt-0.5 px-1 py-1 text-sm font-bold text-white/85 hover:text-white">
          {open ? "Less" : "More"}
        </button>
      ) : null}
    </div>
  );
}

/** Drawn by us, not the player, so the words over the video never cover them. */
function Captions({ video, player, show }: { video: Video["video"]; player: Props["player"]; show: boolean }) {
  const [line, setLine] = useState("");
  useEffect(() => {
    const el = player();
    if (!el || !show || !video.captions.length) return;
    let frame = 0;
    const draw = () => {
      const at = el.currentTime * 1000;
      setLine(video.captions.find((c) => at >= c.from && at < c.to)?.text ?? "");
      if (!el.paused) frame = requestAnimationFrame(draw);
    };
    draw();
    el.addEventListener("play", draw);
    el.addEventListener("seeked", draw);
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener("play", draw);
      el.removeEventListener("seeked", draw);
      setLine("");
    };
  }, [player, show, video.captions]);
  return line ? (
    <p dir="auto" data-watch-caption className="mx-auto mb-4 w-fit max-w-[88%] whitespace-pre-line rounded-lg bg-black/75 px-3 py-1.5 text-center text-[17px] font-semibold leading-snug">
      {line}
    </p>
  ) : null;
}

/** How far through it is. Drag it, or use the arrow keys on it, to go somewhere else. */
function Progress({ player, ms }: { player: Props["player"]; ms: number }) {
  const [at, setAt] = useState(0);
  useEffect(() => {
    const el = player();
    if (!el) return;
    const update = () => setAt(el.currentTime * 1000);
    el.addEventListener("timeupdate", update);
    return () => el.removeEventListener("timeupdate", update);
  }, [player]);
  return (
    <div className="pointer-events-auto px-3.5 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
      <input
        type="range"
        min={0}
        max={ms}
        step={100}
        value={Math.min(at, ms)}
        onChange={(e) => {
          setAt(Number(e.target.value));
          const el = player();
          if (el) el.currentTime = Number(e.target.value) / 1000;
        }}
        aria-label="Where you are in the video"
        aria-valuetext={`${clock(at)} of ${clock(ms)}`}
        className="watch-progress block h-5 w-full cursor-pointer"
        style={{ "--done": `${(Math.min(at, ms) / ms) * 100}%` } as React.CSSProperties}
      />
    </div>
  );
}
