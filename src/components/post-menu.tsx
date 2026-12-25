"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { Ban, CalendarX2, CircleHelp, CircleMinus, CirclePlus, Flag, Hash, Link2, MoreHorizontal, Pencil, Pin, PinOff, Repeat2, Shield, Trash2, Users, VolumeX } from "lucide-react";
import { putBackPostAction, setClubInHomeAction, takeOutPostAction } from "@/app/actions/clubs";
import { cancelEventAction } from "@/app/actions/events";
import { followTopicAction, setAmountAction } from "@/app/actions/feed";
import { deletePostAction, pinPostAction } from "@/app/actions/posts";
import { blockAction, muteAction } from "@/app/actions/social";
import type { FeedEntry } from "@/lib/feed-merge";
import type { Why } from "@/lib/feed-settings";
import type { PostClub } from "@/server/views";
import { useFeed } from "./infinite";

type Props = {
  postId: string;
  authorId: string;
  authorUsername: string;
  isOwn: boolean;
  canEdit: boolean;
  isPinned: boolean;
  signedIn: boolean;
  isModerator: boolean;
  /** In Home: what let this post in, and who shared it if it's a repost. */
  why?: Why;
  reposter?: { id: string; username: string };
  club?: PostClub | null;
  /** It's an event: whether it's still to come, and how many people besides you are going. */
  event?: { open: boolean; others: number };
  /** Shown on the club's own page. */
  inPlace?: boolean;
};

export function PostMenu(props: Props) {
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const ref = useRef<HTMLDivElement>(null);
  const feed = useFeed();

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  // The server re-renders page one after an action; `gone` clears the rows from pages loaded by scrolling.
  const thisPost = (e: FeedEntry) => e.postId === props.postId;
  const thisPerson = (e: FeedEntry) => e.authorId === props.authorId || e.reposterId === props.authorId;

  function run(confirmText: string | null, action: () => Promise<{ ok: boolean; error?: string }>, gone?: (e: FeedEntry) => boolean) {
    if (confirmText && !window.confirm(confirmText)) return;
    setOpen(false);
    startTransition(async () => {
      const res = await action();
      if (!res.ok && res.error) alert(res.error);
      if (res.ok && gone) feed?.remove(gone);
    });
  }

  function takeOut(club: PostClub) {
    const note = window.prompt(`Take this post out of ${club.name}? It stays on @${props.authorUsername}'s profile. You can say why, for the public log (optional):`);
    // Null means they pressed Cancel. An empty box is a yes without a reason.
    if (note === null) return;
    run(null, () => takeOutPostAction(props.postId, note), props.inPlace || why?.kind === "club" ? thisPost : undefined);
  }

  const { why, reposter, club, event } = props;
  const deleteText = event?.open && event.others
    ? "Delete this event? It just disappears, and nobody who's going is told. To let them know, cancel it instead."
    : `Delete this ${event ? "event" : "post"}? This can't be undone.`;
  const item = "flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-sm font-semibold hover:bg-surface-2";

  return (
    <div className="pointer-events-auto relative ml-auto" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="-m-1.5 rounded-full p-1.5 text-muted hover:bg-accent-soft hover:text-accent disabled:opacity-50"
        aria-label="More options"
        aria-expanded={open}
        disabled={pending}
      >
        <MoreHorizontal size={18} />
      </button>
      {open ? (
        <div className="absolute right-0 top-7 z-30 w-60 overflow-hidden rounded-xl border border-line bg-surface py-1 shadow-card">
          {why ? (
            <div className="mb-1 border-b border-line pb-1">
              <Link href="/settings/feed" className="flex gap-2.5 px-3.5 py-2.5 text-left text-sm hover:bg-surface-2">
                <CircleHelp size={16} className="mt-0.5 shrink-0 text-muted" />
                <span className="min-w-0 break-words">
                  In your Home because you{why.kind === "club" ? "’re in" : " follow"}{" "}
                  <strong>
                    {why.kind === "topic" ? `#${why.tag}` : why.kind === "club" ? <bdi>{club?.name}</bdi> : `@${reposter?.username ?? props.authorUsername}`}
                  </strong>
                  {why.kind === "repost" ? ", who reposted it" : ""}. <span className="font-semibold text-accent">Change your feed</span>
                </span>
              </Link>
              {why.kind === "topic" ? (
                <button type="button" className={item} onClick={() => run(null, () => followTopicAction(why.tag, false), (e) => e.topic === why.tag)}>
                  <Hash size={16} className="shrink-0" /> <span className="min-w-0 truncate">Unfollow #{why.tag}</span>
                </button>
              ) : null}
              {why.kind === "club" && club ? (
                <button type="button" className={item} onClick={() => run(null, () => setClubInHomeAction(club.id, false), (e) => e.club === club.id)}>
                  <Users size={16} /> Keep this club out of Home
                </button>
              ) : null}
              {reposter ? (
                <button type="button" className={item} onClick={() => run(null, () => setAmountAction(reposter.id, "no_reposts"), (e) => e.reposterId === reposter.id)}>
                  <Repeat2 size={16} className="shrink-0" /> <span className="min-w-0 truncate">No reposts from @{reposter.username}</span>
                </button>
              ) : null}
            </div>
          ) : null}
          {props.isOwn ? (
            <>
              {props.canEdit ? (
                <Link href={`/p/${props.postId}/edit`} className={item}>
                  <Pencil size={16} /> Edit {event ? "event" : "post"}
                </Link>
              ) : null}
              {event?.open ? (
                <button
                  type="button"
                  className={item}
                  onClick={() => run(`Cancel this event? It stays up, marked as cancelled${event.others ? ", and everyone who's going is told" : ""}. This can't be undone.`, () => cancelEventAction(props.postId))}
                >
                  <CalendarX2 size={16} /> Cancel event
                </button>
              ) : null}
              <button type="button" className={item} onClick={() => run(null, () => pinPostAction(props.postId, !props.isPinned))}>
                {props.isPinned ? <PinOff size={16} /> : <Pin size={16} />} {props.isPinned ? "Unpin from profile" : "Pin to profile"}
              </button>
              <button
                type="button"
                className={`${item} text-danger`}
                onClick={() => run(deleteText, () => deletePostAction(props.postId), thisPost)}
              >
                <Trash2 size={16} /> Delete {event ? "event" : "post"}
              </button>
            </>
          ) : props.signedIn ? (
            <>
              <button
                type="button"
                className={item}
                onClick={() =>
                  run(`Mute @${props.authorUsername}? You won't see their posts. They won't know.`, () => muteAction(props.authorId, true), thisPerson)
                }
              >
                <VolumeX size={16} /> Mute @{props.authorUsername}
              </button>
              <button
                type="button"
                className={item}
                onClick={() =>
                  run(
                    `Block @${props.authorUsername}? Neither of you will see the other, and any follows are removed.`,
                    () => blockAction(props.authorId, true),
                    thisPerson,
                  )
                }
              >
                <Ban size={16} /> Block @{props.authorUsername}
              </button>
              <Link href={`/report?post=${props.postId}`} className={`${item} text-danger`}>
                <Flag size={16} /> Report post
              </Link>
            </>
          ) : null}
          <button
            type="button"
            className={item}
            onClick={() => {
              navigator.clipboard?.writeText(`${window.location.origin}/p/${props.postId}`);
              setOpen(false);
            }}
          >
            <Link2 size={16} /> Copy link
          </button>
          {club?.canModerate ? (
            <button type="button" className={item} onClick={() => (club.takenOut ? run(null, () => putBackPostAction(props.postId)) : takeOut(club))}>
              {club.takenOut ? <CirclePlus size={16} /> : <CircleMinus size={16} />} {club.takenOut ? "Put back in the club" : "Take out of the club"}
            </button>
          ) : null}
          {props.isModerator ? (
            <Link href={`/admin/post/${props.postId}`} className={item}>
              <Shield size={16} /> Moderate
            </Link>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
