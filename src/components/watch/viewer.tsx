"use client";

/**
 * Watch, full screen: videos one after another, newest first, swiped up like a
 * page. Nothing moves on until you do, each one plays once, and when you've
 * seen what's new it says so and stops. Anything older is there if you ask.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Captions, CaptionsOff, ChevronDown, ChevronUp, LoaderCircle, Volume2, VolumeX, X } from "lucide-react";
import { reviveDates } from "@/lib/feed-merge";
import { placeIn, sortOut, withLine, withSeen, type Place, type Scope } from "@/lib/watch";
import type { GridPage } from "@/server/services/feeds";
import type { PostView } from "@/server/views";
import { shortcutsOff } from "../shortcuts";
import { Clip, Frame, videoOf } from "./clip";
import { recall, remember } from "./memory";

type Props = {
  viewer: { id: string; hideCounts: boolean } | null;
  page: GridPage;
  /** Which feed this is, for loading more of it (see lib/feed-source.ts). */
  query: string;
  /** Following and Everyone stop at what's new to you. */
  scope?: Scope;
  /** One person's videos, which stop at their first. */
  person?: string;
};

type Slide = { kind: "clip"; post: PostView } | { kind: "loading" | "stuck" | "caught-up" | "everything" };
type Kept = { posts: PostView[]; cursor: string | null; place: Place; older: boolean; index: number; uncovered: string[] };

/** Where you were, by history entry, so Back from a post lands on the video you left. */
const kept = new Map<string, Kept>();
/** Sound stays how you left it until you close the tab. It starts off, so nobody's caught out in a quiet room. */
let soundWanted = false;

const NOWHERE: Place = { line: null, seen: [] };
/** Flicked past in less than this isn't watched. */
const WATCHED_MS = 1500;
const CAPTIONS_OFF = "noelons:captions-off";

const round = "grid size-11 shrink-0 place-items-center rounded-full bg-black/35 text-white backdrop-blur transition-colors hover:bg-black/55";
const arrow = "grid size-12 place-items-center rounded-full bg-white/15 text-white backdrop-blur transition-colors hover:bg-white/25 disabled:opacity-30";
const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const savesData = () => !!(navigator as { connection?: { saveData?: boolean } }).connection?.saveData;

export function WatchViewer({ viewer, page, query, scope, person }: Props) {
  const router = useRouter();
  const memoryKey = `${router.bfcacheId}|${viewer?.id}|${query}`;
  const [before] = useState(() => kept.get(memoryKey));
  const viewerId = viewer?.id ?? null;
  const remembers = !!scope && !!viewerId;

  const [posts, setPosts] = useState(before?.posts ?? page.posts);
  const [cursor, setCursor] = useState(before ? before.cursor : page.nextCursor);
  const [status, setStatus] = useState<"idle" | "loading" | "error">("idle");
  // As it was on the way in, so what you watch now doesn't vanish from under you. The server can't know it.
  const [place, setPlace] = useState<Place | null>(before?.place ?? (remembers ? null : NOWHERE));
  const [older, setOlder] = useState(before?.older ?? false);
  const [index, setIndex] = useState(before?.index ?? 0);
  const [uncovered, setUncovered] = useState<string[]>(before?.uncovered ?? []);
  const [sound, setSound] = useState(false);
  const [captionsOn, setCaptionsOn] = useState(true);
  const [autoplay, setAutoplay] = useState(true);

  const track = useRef<HTMLDivElement>(null);
  const players = useRef<Array<HTMLVideoElement | null>>([null, null, null]);

  const { slides, complete, freshCount } = useMemo(() => {
    if (!place) return { slides: [] as Slide[], complete: false, freshCount: 0 };
    const { fresh, rest, complete } = sortOut(posts.filter(videoOf), cursor, place, remembers ? viewerId! : "");
    const clips = (list: PostView[]): Slide[] => list.map((post) => ({ kind: "clip", post }));
    const waiting: Slide = { kind: status === "error" ? "stuck" : "loading" };
    const slides = clips(fresh);
    if (!complete) slides.push(waiting);
    else if (!rest.length && !cursor) slides.push({ kind: "everything" });
    else {
      slides.push({ kind: "caught-up" });
      if (older) slides.push(...clips(rest), cursor ? waiting : { kind: "everything" });
    }
    return { slides, complete, freshCount: fresh.length };
  }, [posts, cursor, place, older, status, remembers, viewerId]);

  const showing = slides[index] as Slide | undefined;
  const post = showing?.kind === "clip" ? showing.post : undefined;
  const isCovered = (p: PostView) => !!p.contentWarning && p.author.id !== viewerId && !uncovered.includes(p.id);

  // Before the first paint: what only this browser knows, and the video you left.
  useLayoutEffect(() => {
    if (remembers) setPlace((p) => p ?? placeIn(recall(viewerId!), scope!));
    setSound(soundWanted);
    setAutoplay(!reducedMotion() && !savesData());
    try {
      setCaptionsOn(localStorage.getItem(CAPTIONS_OFF) !== "1");
    } catch {
      /* storage blocked: captions stay on */
    }
  }, [remembers, viewerId, scope]);
  useLayoutEffect(() => {
    const t = track.current;
    if (t && before) t.scrollTop = before.index * t.clientHeight;
  }, [before]);

  useEffect(() => {
    if (!place) return;
    kept.delete(memoryKey);
    kept.set(memoryKey, { posts, cursor, place, older, index, uncovered });
    if (kept.size > 5) kept.delete(kept.keys().next().value!);
  }, [memoryKey, posts, cursor, place, older, index, uncovered]);

  // Turning the phone changes the height of a page: stay on the same video.
  useEffect(() => {
    const t = track.current!;
    let height = t.clientHeight;
    const ro = new ResizeObserver(() => {
      if (t.clientHeight === height) return;
      height = t.clientHeight;
      t.scrollTop = index * height;
    });
    ro.observe(t);
    return () => ro.disconnect();
  }, [index]);

  const load = useCallback(async () => {
    if (!cursor) return;
    setStatus("loading");
    try {
      const res = await fetch(`/api/feed?${query}&cursor=${cursor}`);
      if (!res.ok) throw new Error(`watch: ${res.status}`);
      const next = JSON.parse(await res.text(), reviveDates) as GridPage;
      setPosts((have) => [...have, ...next.posts.filter((p) => !have.some((h) => h.id === p.id))]);
      setCursor(next.nextCursor);
      setStatus("idle");
    } catch {
      setStatus("error");
    }
  }, [cursor, query]);

  // Only as far as what's new, until you ask for older ones.
  const wantsMore = !!place && !!cursor && (complete ? older && index >= slides.length - 4 : index >= freshCount - 3);
  useEffect(() => {
    if (wantsMore && status === "idle") void load();
  }, [wantsMore, status, load]);

  const watching = post?.id;
  useEffect(() => {
    if (!remembers || !watching) return;
    const timer = setTimeout(() => remember(viewerId!, (m) => withSeen(m, watching)), WATCHED_MS);
    return () => clearTimeout(timer);
  }, [remembers, viewerId, watching]);

  const atEnd = showing?.kind === "caught-up" || showing?.kind === "everything";
  const newest = posts[0]?.id;
  useEffect(() => {
    if (remembers && atEnd && newest) remember(viewerId!, (m) => withLine(m, scope!, newest));
  }, [remembers, viewerId, scope, atEnd, newest]);

  const close = () => (window.history.length > 1 ? router.back() : router.push("/"));
  function go(to: number) {
    const t = track.current!;
    if (to < 0 || to >= slides.length) return;
    t.scrollTo({ top: to * t.clientHeight, behavior: reducedMotion() ? "auto" : "smooth" });
  }
  function showOlder() {
    flushSync(() => setOlder(true));
    const t = track.current!;
    t.scrollTo({ top: (index + 1) * t.clientHeight, behavior: reducedMotion() ? "auto" : "smooth" });
  }

  function turnSound(on: boolean) {
    soundWanted = on;
    // Straight away and on all of them: iPhones only allow sound from a player that was touched, or one like it.
    for (const el of players.current) if (el) el.muted = !on;
    setSound(on);
  }
  function turnCaptions(on: boolean) {
    setCaptionsOn(on);
    try {
      if (on) localStorage.removeItem(CAPTIONS_OFF);
      else localStorage.setItem(CAPTIONS_OFF, "1");
    } catch {
      /* it lasts until they leave */
    }
  }

  useEffect(() => {
    const here = (selector: string) => track.current?.querySelector<HTMLElement>(`section:not([inert]) ${selector}`);
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      const on = e.target as HTMLElement;
      const slider = on.matches("input");
      const el = players.current[index % 3];
      if (e.key === "Escape") close();
      else if (e.key === "PageDown" || (e.key === "ArrowDown" && !slider)) go(index + 1);
      else if (e.key === "PageUp" || (e.key === "ArrowUp" && !slider)) go(index - 1);
      else if (post && el && !slider && (e.key === "ArrowLeft" || e.key === "ArrowRight")) el.currentTime = Math.max(0, el.currentTime + (e.key === "ArrowLeft" ? -5 : 5));
      else if (e.key === " " && !on.closest("a, button")) here("[data-watch-toggle]")?.click();
      // Single letters can trip up people who talk to their computer, so they can be switched off.
      else if (e.key.length !== 1 || e.key === " " || shortcutsOff()) return;
      else if (e.key === "j") go(index + 1);
      else if (e.key === "k") go(index - 1);
      else if (e.key === "m") turnSound(!sound);
      else if (e.key === "c") turnCaptions(!captionsOn);
      else if (e.key === "l") here("[data-watch-action=like]")?.click();
      else if (e.key === "b") here("[data-watch-action=bookmark]")?.click();
      else if (e.key === "r") here("[data-watch-action=reply]")?.click();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const around = [index - 1, index, index + 1];

  return (
    <main className="fixed inset-0 bg-[#0b0a0e] text-white">
      <h1 className="sr-only">{person ? `Videos by @${person}` : "Watch"}</h1>
      <p className="sr-only" aria-live="polite">
        {post ? `${post.author.displayName}: ${isCovered(post) ? `content warning, ${post.contentWarning}` : videoOf(post)?.alt || "video"}` : ""}
      </p>
      <div
        ref={track}
        tabIndex={-1}
        onScroll={(e) => {
          const t = e.currentTarget;
          setIndex(Math.min(Math.max(0, slides.length - 1), Math.max(0, Math.round(t.scrollTop / t.clientHeight))));
        }}
        className="no-scrollbar relative h-full snap-y snap-mandatory overflow-y-auto overscroll-contain outline-none"
      >
        {/*
          Players: three of them, however many videos there are, moving down the page as you do. Keeping the
          same ones is what lets sound stay on: an iPhone allows it for each player, not for the page.
        */}
        {players.current.map((_, n) => {
          const i = around.find((x) => (x + 3) % 3 === n)!;
          const slide = slides[i] as Slide | undefined;
          const media = slide?.kind === "clip" ? videoOf(slide.post) : undefined;
          const shown = media && slide?.kind === "clip" && !isCovered(slide.post) ? media : undefined;
          return (
            <div key={n} aria-hidden hidden={!media} className="absolute inset-x-0 flex h-full items-center justify-center" style={{ top: `${Math.max(0, i) * 100}%` }}>
              <Frame media={media ?? BLANK} className="bg-black">
                <video
                  ref={(el) => {
                    players.current[n] = el;
                  }}
                  src={shown?.video.url}
                  poster={shown?.url}
                  preload={i === index ? "auto" : i > index ? "metadata" : "none"}
                  muted={!sound}
                  playsInline
                  tabIndex={-1}
                  // With nothing to show it would keep the last picture it had, behind somebody else's warning.
                  className={`absolute inset-0 size-full object-contain ${shown ? "" : "invisible"}`}
                />
              </Frame>
            </div>
          );
        })}

        {slides.map((slide, i) => (
          <section
            key={slide.kind === "clip" ? slide.post.id : slide.kind === "caught-up" ? "caught-up" : "last"}
            aria-label={slide.kind === "clip" ? `Video by ${slide.post.author.displayName}` : undefined}
            inert={i !== index}
            className="relative flex h-full w-full snap-center snap-always items-center justify-center"
          >
            {/* Only the one you're on and the ones either side of it. */}
            {Math.abs(i - index) > 1 ? null : slide.kind === "clip" ? (
              <Placed
                n={i % 3}
                players={players}
                post={slide.post}
                viewerId={viewerId}
                hideCounts={viewer?.hideCounts ?? false}
                current={i === index}
                autoplay={autoplay}
                sound={sound}
                captionsOn={captionsOn}
                covered={isCovered(slide.post)}
                onUncover={() => setUncovered((u) => [...u, slide.post.id])}
                onSound={() => turnSound(true)}
                onRefused={() => setSound(false)}
              />
            ) : slide.kind === "loading" ? (
              <p role="status">
                <LoaderCircle size={36} className="animate-spin text-white/70" aria-label="Loading more videos" />
              </p>
            ) : slide.kind === "stuck" ? (
              <Message title="Couldn't load more" body="Check your connection, then try again.">
                <button type="button" onClick={load} className={primary}>
                  Try again
                </button>
              </Message>
            ) : (
              <End kind={slide.kind} news={freshCount > 0} scope={scope} person={person} remembers={remembers} onClose={close} onOlder={showOlder} older={older} />
            )}
          </section>
        ))}
      </div>

      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center gap-1 bg-linear-to-b from-black/55 to-transparent px-2 sm:gap-2 sm:px-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-8 *:pointer-events-auto">
        <button type="button" onClick={close} className={round} aria-label="Close" title="Close">
          <X size={22} />
        </button>
        {scope && viewer ? (
          // `replace`, so Close leaves Watch however often you switch.
          <nav aria-label="Whose videos" className="mx-auto flex [text-shadow:0_1px_3px_rgb(0_0_0/0.6)]">
            <Tab href="/watch" on={scope === "following"} label="Following" />
            <Tab href="/watch/everyone" on={scope === "everyone"} label="Everyone" />
          </nav>
        ) : (
          <p className="mx-auto min-w-0 truncate text-[15px] font-bold [text-shadow:0_1px_3px_rgb(0_0_0/0.6)]">{person ? `@${person}` : "Watch"}</p>
        )}
        {post && videoOf(post)?.video.captions.length ? (
          <button type="button" onClick={() => turnCaptions(!captionsOn)} aria-pressed={captionsOn} className={round} aria-label="Captions" title={captionsOn ? "Turn captions off" : "Turn captions on"}>
            {captionsOn ? <Captions size={21} /> : <CaptionsOff size={21} />}
          </button>
        ) : null}
        <button type="button" onClick={() => turnSound(!sound)} aria-pressed={sound} className={round} aria-label="Sound" title={sound ? "Turn sound off" : "Turn sound on"}>
          {sound ? <Volume2 size={21} /> : <VolumeX size={21} />}
        </button>
      </div>

      {/* Phones swipe. These are for a mouse, the Tab key and screen readers. */}
      <div className="flex flex-col gap-3 phone:not-focus-within:sr-only phone:fixed phone:right-3 phone:top-20 roomy:absolute roomy:right-4 roomy:top-1/2 roomy:-translate-y-1/2">
        <button type="button" onClick={() => go(index - 1)} disabled={index === 0} aria-label="Previous video" title="Previous" className={arrow}>
          <ChevronUp size={26} />
        </button>
        <button type="button" onClick={() => go(index + 1)} disabled={index >= slides.length - 1} aria-label="Next video" title="Next" className={arrow}>
          <ChevronDown size={26} />
        </button>
      </div>
    </main>
  );
}

const BLANK = { width: 9, height: 16 };

/** Gives a clip a way to its player that stays the same for as long as it's in that place. */
function Placed({ n, players, post, ...rest }: { n: number; players: React.RefObject<Array<HTMLVideoElement | null>>; post: PostView } & Omit<React.ComponentProps<typeof Clip>, "player" | "media" | "post">) {
  const player = useCallback(() => players.current[n], [players, n]);
  return <Clip post={post} media={videoOf(post)!} player={player} {...rest} />;
}

function Tab({ href, on, label }: { href: string; on: boolean; label: string }) {
  return (
    <Link href={href} replace aria-current={on ? "page" : undefined} className={`relative px-3 py-2.5 text-[15px] font-bold max-[374px]:px-1.5 max-[374px]:text-sm ${on ? "" : "text-white/70 hover:text-white"}`}>
      {label}
      {on ? <span className="absolute inset-x-0 bottom-1 mx-auto h-[3px] w-7 rounded-full bg-white" /> : null}
    </Link>
  );
}

const primary = "btn h-11 bg-white px-5 text-[#18141d] hover:bg-white/90";
const secondary = "btn h-11 bg-white/15 px-5 hover:bg-white/25";

export function Message({ title, body, icon, children }: { title: string; body: string; icon?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center px-8 text-center">
      {icon}
      <h2 className="font-display text-3xl font-extrabold tracking-tight">{title}</h2>
      <p className="mt-2 max-w-xs text-white/75">{body}</p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">{children}</div>
    </div>
  );
}

function End({ kind, news, scope, person, remembers, older, onClose, onOlder }: { kind: "caught-up" | "everything"; news: boolean; scope?: Scope; person?: string; remembers: boolean; older: boolean; onClose: () => void; onOlder: () => void }) {
  const from = scope === "following" ? "the people you follow" : "everyone here";
  const caughtUp = kind === "caught-up";
  const title = caughtUp || (remembers && !older) ? "You’re all caught up" : "That’s everything";
  const body = caughtUp
    ? news
      ? `That’s every new video from ${from}. Nothing else is going to start.`
      : `Nothing new from ${from} since you were last here.`
    : person
      ? `You’ve reached @${person}’s first video.`
      : `That’s every video from ${from}, back to the very first.`;
  return (
    <Message title={title} body={body}>
      <button type="button" onClick={onClose} className={primary}>
        Done
      </button>
      {caughtUp && !older ? (
        <button type="button" onClick={onOlder} className={secondary}>
          Watch older ones
        </button>
      ) : null}
    </Message>
  );
}
