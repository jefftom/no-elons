"use client";

/**
 * Today, full screen: one page for each person, swiped sideways like the photo
 * viewer, and a tap to go through what they shared.
 *
 * There's no timer. Nothing moves on until you do, and after the last person
 * it says so and stops.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState, useTransition } from "react";
import { ChevronLeft, ChevronRight, Flag, Heart, Shield, Trash2, TriangleAlert, X } from "lucide-react";
import { deleteTodayAction, likeTodayAction } from "@/app/actions/today";
import { ruleTitle } from "@/lib/rules";
import { firstUnseen, paperBackground, timeLeft } from "@/lib/today";
import type { TodayPerson } from "@/server/views";
import { Avatar } from "../avatar";
import { RelativeTime } from "../relative-time";
import { TodayCard } from "./card";
import { getSeen, markSeen } from "./seen";

type Props = {
  viewer: { id: string; isModerator: boolean };
  people: TodayPerson[];
  /** Which person to open on, and which of theirs. Without one it's the first you haven't seen. */
  start?: number;
  item?: string;
  /** Going through everyone: finish with a page that says that's all. Otherwise the end takes you back. */
  everyone?: { more: boolean };
};

const round = "grid size-11 shrink-0 place-items-center rounded-full bg-black/35 text-white backdrop-blur transition-colors hover:bg-black/55";
const arrow =
  "grid size-11 place-items-center rounded-full bg-white/15 text-white backdrop-blur transition-colors hover:bg-white/25 max-sm:not-focus-visible:sr-only max-sm:fixed max-sm:bottom-3 max-sm:left-1/2 sm:absolute sm:top-1/2 sm:-translate-y-1/2";
const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function TodayViewer({ viewer, people, start = 0, item, everyone }: Props) {
  const router = useRouter();
  const track = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState(start);
  /** How far through each person you are, by their id. */
  const [at, setAt] = useState<Record<string, number>>({});
  // Kept here, not with each person, so they're still right when you swipe back.
  const [liked, setLiked] = useState<Record<string, boolean>>({});
  const [uncovered, setUncovered] = useState<string[]>([]);
  const lastPage = everyone ? people.length : people.length - 1;

  // Before the first paint, so it opens in the right place instead of jumping there. The server can't know it.
  const opened = useRef(false);
  useLayoutEffect(() => {
    if (opened.current) return;
    opened.current = true;
    const t = track.current!;
    t.scrollLeft = start * t.clientWidth;
    const seen = getSeen();
    setAt(
      Object.fromEntries(
        people.map(({ person, items }, i) => {
          const ids = items.map((x) => x.id);
          const asked = i === start && item ? ids.indexOf(item) : -1;
          return [person.id, asked < 0 ? firstUnseen(ids, seen[person.id]) : asked];
        }),
      ),
    );
  }, [people, start, item]);

  // Turning the phone changes the width of a page: stay with the same person.
  useEffect(() => {
    const t = track.current!;
    let width = t.clientWidth;
    const ro = new ResizeObserver(() => {
      if (t.clientWidth === width) return;
      width = t.clientWidth;
      t.scrollLeft = page * width;
    });
    ro.observe(t);
    return () => ro.disconnect();
  }, [page]);

  const current = people[page] as TodayPerson | undefined;
  const position = (p: TodayPerson) => Math.min(at[p.person.id] ?? 0, p.items.length - 1);
  const showing = current && at[current.person.id] !== undefined ? current.items[position(current)] : undefined;

  useEffect(() => {
    if (current && showing) markSeen(current.person.id, showing.id);
  }, [current, showing]);

  // Have the next photo ready, so a tap doesn't land on an empty screen.
  const upNext = current && (current.items[position(current) + 1] ?? people[page + 1]?.items[position(people[page + 1])]);
  const nextPhoto = upNext && !upNext.contentWarning ? upNext.photo?.url : undefined;
  useEffect(() => {
    if (nextPhoto) new Image().src = nextPhoto;
  }, [nextPhoto]);

  const close = () => (window.history.length > 1 ? router.back() : router.push("/"));

  function turnTo(to: number) {
    const t = track.current!;
    t.scrollTo({ left: to * t.clientWidth, behavior: reducedMotion() ? "auto" : "smooth" });
  }
  function next() {
    if (current && position(current) < current.items.length - 1) setAt({ ...at, [current.person.id]: position(current) + 1 });
    else if (page < lastPage) turnTo(page + 1);
    else close();
  }
  function back() {
    if (current && position(current) > 0) setAt({ ...at, [current.person.id]: position(current) - 1 });
    else if (page > 0) turnTo(page - 1);
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "ArrowRight") next();
      else if (e.key === "ArrowLeft") back();
      else if (e.key === "Escape") close();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <main className="fixed inset-0 bg-[#0b0a0e] text-white">
      <h1 className="sr-only">Today</h1>
      <p className="sr-only" aria-live="polite">
        {current && showing ? `${current.person.displayName}, ${position(current) + 1} of ${current.items.length}` : !current ? "That’s everyone" : ""}
      </p>
      <div
        ref={track}
        onScroll={(e) => {
          const t = e.currentTarget;
          setPage(Math.min(lastPage, Math.max(0, Math.round(t.scrollLeft / t.clientWidth))));
        }}
        className="no-scrollbar flex h-full snap-x snap-mandatory overflow-x-auto overscroll-contain"
      >
        {people.map((p, i) => (
          <section key={p.person.id} aria-label={p.person.displayName} inert={i !== page} className="flex h-full w-full shrink-0 snap-center snap-always items-center justify-center sm:py-5">
            {/* Only the page you're on and the ones either side of it. */}
            {Math.abs(i - page) <= 1 ? (
              <Person
                {...p}
                index={position(p)}
                viewer={viewer}
                liked={liked}
                onLiked={(id, to) => setLiked((l) => ({ ...l, [id]: to }))}
                uncovered={uncovered}
                onUncover={(id) => setUncovered((u) => [...u, id])}
                onNext={next}
                onBack={back}
                onClose={close}
              />
            ) : null}
          </section>
        ))}
        {everyone ? (
          <section aria-label="The end" inert={page !== lastPage} className="flex h-full w-full shrink-0 snap-center snap-always flex-col items-center justify-center px-8 text-center">
            <h2 className="font-display text-3xl font-extrabold tracking-tight">That’s everyone</h2>
            <p className="mt-2 max-w-xs text-white/75">
              {everyone.more ? "Those were the latest 100 people. For anyone else, look on their profile." : "Nothing more to load. That’s all there is from the people you follow."}
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <button type="button" onClick={close} className="btn h-11 bg-white px-5 text-[#18141d] hover:bg-white/90">
                Done
              </button>
              <Link href="/compose/today" className="btn h-11 bg-white/15 px-5 hover:bg-white/25">
                Add to Today
              </Link>
            </div>
          </section>
        ) : null}
      </div>
      {/* Phones tap the card itself. These are for a mouse, the Tab key and screen readers, and stay put so none of them lose their place. */}
      {page > 0 || (current && position(current) > 0) ? (
        <button type="button" onClick={back} aria-label="Previous" className={`${arrow} sm:left-[max(0.5rem,calc(50%-(100dvh-2.5rem)*9/32-4rem))]`}>
          <ChevronLeft size={24} />
        </button>
      ) : null}
      {current ? (
        <button type="button" onClick={next} aria-label="Next" className={`${arrow} sm:right-[max(0.5rem,calc(50%-(100dvh-2.5rem)*9/32-4rem))]`}>
          <ChevronRight size={24} />
        </button>
      ) : null}
    </main>
  );
}

type PersonProps = TodayPerson & {
  index: number;
  viewer: Props["viewer"];
  liked: Record<string, boolean>;
  onLiked: (id: string, liked: boolean) => void;
  uncovered: string[];
  onUncover: (id: string) => void;
  onNext: () => void;
  onBack: () => void;
  onClose: () => void;
};

function Person({ person, items, index, viewer, liked, onLiked, uncovered, onUncover, onNext, onBack, onClose }: PersonProps) {
  const item = items[index];
  const own = person.id === viewer.id;
  const [pending, startTransition] = useTransition();
  const isLiked = liked[item.id] ?? item.liked;
  const covered = !!item.contentWarning && !own && !uncovered.includes(item.id);

  function toggleLike() {
    const to = !isLiked;
    onLiked(item.id, to);
    startTransition(async () => {
      const res = await likeTodayAction(item.id, to);
      if (res.ok) return;
      onLiked(item.id, !to);
      alert(res.error);
    });
  }

  function remove() {
    if (!window.confirm("Delete this from Today? It goes straight away, for everyone.")) return;
    startTransition(async () => {
      const res = await deleteTodayAction(item.id);
      if (!res.ok) alert(res.error);
    });
  }

  function tap(e: React.MouseEvent<HTMLDivElement>) {
    if ((e.target as Element).closest("a, button")) return;
    const box = e.currentTarget.getBoundingClientRect();
    if (e.clientX - box.left < box.width / 3) onBack();
    else onNext();
  }

  return (
    <div className="relative h-full w-full sm:aspect-[9/16] sm:w-auto sm:max-w-full">
      <div onClick={tap} className="relative h-full w-full cursor-pointer touch-manipulation select-none overflow-hidden sm:rounded-3xl">
        {item.removedFor ? <Removed rule={item.removedFor} /> : covered ? <Cover warning={item.contentWarning!} onShow={() => onUncover(item.id)} /> : <TodayCard item={item} room />}

        <div className="absolute inset-x-0 top-0 bg-linear-to-b from-black/60 to-transparent px-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-8">
          <div aria-hidden className="flex gap-1">
            {items.map((x, i) => (
              <span key={x.id} className={`h-[3px] flex-1 rounded-full ${i <= index ? "bg-white" : "bg-white/35"}`} />
            ))}
          </div>
          <div className="mt-2.5 flex items-center gap-2">
            <Link href={`/@${person.username}`} className="mr-auto flex min-w-0 items-center gap-2.5 [text-shadow:0_1px_3px_rgb(0_0_0/0.6)]">
              <Avatar user={person} size={36} />
              <span className="min-w-0">
                <span className="block truncate text-[15px] font-bold leading-tight">{person.displayName}</span>
                <span className="block text-[13px] leading-tight text-white/85">
                  <RelativeTime date={item.createdAt} />
                  {own ? <span suppressHydrationWarning> · {timeLeft(item.expiresAt)}</span> : null}
                </span>
              </span>
            </Link>
            {viewer.isModerator && !own ? (
              <Link href={`/admin/today/${item.id}`} className={round} aria-label="Moderate" title="Moderate">
                <Shield size={18} />
              </Link>
            ) : null}
            <button type="button" onClick={onClose} className={round} aria-label="Close" title="Close">
              <X size={20} />
            </button>
          </div>
        </div>

        <div className="absolute inset-x-0 bottom-0 flex items-center justify-between px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          {own ? (
            item.removedFor ? null : (
              <button type="button" onClick={remove} disabled={pending} className={`${round} ml-auto`} aria-label="Delete from Today" title="Delete from Today">
                <Trash2 size={19} />
              </button>
            )
          ) : (
            <>
              <Link href={`/report?today=${item.id}&user=${person.id}`} className={round} aria-label="Report" title="Report">
                <Flag size={18} />
              </Link>
              <button type="button" onClick={toggleLike} aria-label={isLiked ? "Unlike" : "Like"} title={`${person.displayName} will know you liked it`} aria-pressed={isLiked} className={`${round} ${isLiked ? "text-[#ff6b81]" : ""}`}>
                <Heart size={22} fill={isLiked ? "currentColor" : "none"} className={isLiked ? "animate-[pop_.25s_ease-out]" : ""} />
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Cover({ warning, onShow }: { warning: string; onShow: () => void }) {
  return (
    <div className="flex h-full flex-col items-center justify-center px-8 text-center" style={{ background: paperBackground("ink") }}>
      <TriangleAlert size={32} className="text-[#fbbf24]" />
      <p className="mt-3 text-sm font-semibold text-white/75">Content warning</p>
      <p dir="auto" className="mt-1 max-w-full break-words font-display text-2xl font-extrabold">
        {warning}
      </p>
      <button type="button" onClick={onShow} className="btn mt-5 h-11 bg-white px-5 text-[#18141d] hover:bg-white/90">
        Show it
      </button>
    </div>
  );
}

/** Only its author sees this. */
function Removed({ rule }: { rule: string }) {
  return (
    <div className="flex h-full flex-col items-center justify-center px-8 text-center" style={{ background: paperBackground("ink") }}>
      <p className="font-display text-2xl font-extrabold">Removed by moderators</p>
      <p className="mt-2 text-white/80">
        For breaking the rule “{ruleTitle(rule)}”. Nobody else can see it.{" "}
        <Link href="/transparency" className="font-semibold underline">
          See the public log
        </Link>
      </p>
    </div>
  );
}

