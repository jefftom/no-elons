"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Bookmark, Heart, MessageCircle, PenLine, Repeat2, Share } from "lucide-react";
import { compactNumber } from "@/lib/time";
import { usePostToggles } from "./post-toggles";

type Props = {
  postId: string;
  viewerId: string | null;
  counts: { likes: number; reposts: number; replies: number; quotes: number };
  viewerState: { liked: boolean; reposted: boolean; bookmarked: boolean } | null;
  hideCounts: boolean;
  size?: "md" | "lg";
};

function Count({ n, hidden }: { n: number; hidden: boolean }) {
  if (hidden || n <= 0) return null;
  return <span className="tabular-nums">{compactNumber(n)}</span>;
}

export function PostActions({ postId, viewerId, counts, viewerState, hideCounts, size = "md" }: Props) {
  const state = usePostToggles({ postId, viewerId, viewerState, counts });
  const [repostMenu, setRepostMenu] = useState(false);
  const [copied, setCopied] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const icon = size === "lg" ? 22 : 18;

  useEffect(() => {
    if (!repostMenu) return;
    const close = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setRepostMenu(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setRepostMenu(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [repostMenu]);

  const toggleLike = () => state.set("liked", !state.liked);
  const toggleBookmark = () => state.set("bookmarked", !state.bookmarked);
  const toggleRepost = () => {
    setRepostMenu(false);
    state.set("reposted", !state.reposted);
  };

  async function share() {
    const url = `${window.location.origin}/p/${postId}`;
    try {
      if (navigator.share && window.matchMedia("(pointer: coarse)").matches) {
        await navigator.share({ url });
        return;
      }
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      /* user cancelled */
    }
  }

  const btn =
    "pointer-events-auto relative inline-flex items-center gap-1.5 rounded-full p-2 -m-2 text-[13px] transition-colors";
  // Pick one text colour per state: two text-* utilities on one element race on stylesheet order.
  const tone = (on: boolean, onClass: string, idleHover: string) => (on ? onClass : `text-muted ${idleHover}`);

  return (
    <div className={`mt-3 flex items-center justify-between ${size === "lg" ? "max-w-none px-2" : "max-w-[440px]"}`}>
      <Link href={`/p/${postId}#reply`} className={`${btn} text-muted hover:text-accent`} aria-label="Reply" data-action="reply">
        <MessageCircle size={icon} />
        <Count n={counts.replies} hidden={hideCounts} />
      </Link>

      <div className="relative flex" ref={menuRef}>
        <button
          type="button"
          onClick={() => state.requireSignIn() && setRepostMenu((v) => !v)}
          className={`${btn} ${tone(state.reposted, "text-repost", "hover:text-repost")}`}
          aria-label={state.reposted ? "Undo repost" : "Repost"}
          aria-expanded={repostMenu}
          data-action="repost"
        >
          <Repeat2 size={icon} />
          <Count n={state.reposts} hidden={hideCounts} />
        </button>
        {repostMenu ? (
          <div data-menu className="pointer-events-auto absolute left-0 top-8 z-30 w-44 overflow-hidden rounded-xl border border-line bg-surface py-1 shadow-card">
            <button type="button" onClick={toggleRepost} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-semibold hover:bg-surface-2">
              <Repeat2 size={16} /> {state.reposted ? "Undo repost" : "Repost"}
            </button>
            <Link
              href={`/compose?quote=${postId}`}
              className="flex w-full items-center gap-2 px-3 py-2 text-sm font-semibold hover:bg-surface-2"
            >
              <PenLine size={16} /> Quote
            </Link>
          </div>
        ) : null}
      </div>

      <button
        type="button"
        onClick={toggleLike}
        className={`${btn} ${tone(state.liked, "text-like", "hover:text-like")}`}
        aria-label={state.liked ? "Unlike" : "Like"}
        aria-pressed={state.liked}
        data-action="like"
      >
        <Heart size={icon} fill={state.liked ? "currentColor" : "none"} className={state.liked ? "animate-[pop_.25s_ease-out]" : ""} />
        <Count n={state.likes} hidden={hideCounts} />
      </button>

      <button
        type="button"
        onClick={toggleBookmark}
        className={`${btn} ${tone(state.bookmarked, "text-accent", "hover:text-accent")}`}
        aria-label={state.bookmarked ? "Remove bookmark" : "Bookmark"}
        aria-pressed={state.bookmarked}
        data-action="bookmark"
      >
        <Bookmark size={icon} fill={state.bookmarked ? "currentColor" : "none"} />
      </button>

      <button type="button" onClick={share} className={`${btn} text-muted hover:text-accent`} aria-label="Share">
        <Share size={icon} />
        {copied ? <span className="absolute -top-7 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-md bg-ink px-2 py-1 text-[11px] font-semibold text-bg">Link copied</span> : null}
      </button>
    </div>
  );
}
