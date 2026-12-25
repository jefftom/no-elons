import Link from "next/link";
import { Heart, Layers, MessageCircle, Play } from "lucide-react";
import { clock } from "@/lib/captions";
import { compactNumber } from "@/lib/time";
import type { PostView } from "@/server/views";

export const PHOTO_GRID = "grid grid-cols-3 gap-0.5 pt-0.5 sm:gap-1";

/** Instagram-style square grid. */
export function PhotoGrid({ posts, hideCounts = false }: { posts: PostView[]; hideCounts?: boolean }) {
  return (
    <div className={PHOTO_GRID}>
      {posts.map((p) => (
        <PhotoTile key={p.id} post={p} hideCounts={hideCounts} />
      ))}
    </div>
  );
}

/** One square. Hover shows counts (unless the viewer hides them). A video opens full screen, with that person's others after it. */
export function PhotoTile({ post: p, hideCounts }: { post: PostView; hideCounts: boolean }) {
  const cover = p.media[0];
  return (
    <Link
      href={cover.video ? `/watch/by/${p.author.username}?from=${p.id}` : `/p/${p.id}`}
      className="group relative block aspect-square overflow-hidden"
      style={{ backgroundColor: cover.color }}
      aria-label={cover.video ? `Video, ${clock(cover.video.ms)}: ${cover.alt || `by @${p.author.username}`}` : cover.alt || `Photo by @${p.author.username}`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={cover.thumbUrl}
        alt={cover.alt}
        loading="lazy"
        decoding="async"
        className={`h-full w-full object-cover transition duration-300 group-hover:scale-[1.03] ${p.contentWarning ? "scale-110 blur-2xl" : ""}`}
      />
      {p.contentWarning ? (
        <span className="absolute inset-0 grid place-items-center p-2 text-center text-xs font-bold text-white drop-shadow">
          CW: {p.contentWarning}
        </span>
      ) : null}
      {cover.video ? (
        <span className="absolute bottom-1.5 left-1.5 flex items-center gap-1 rounded-md bg-black/70 px-1.5 py-0.5 text-[11px] font-bold tabular-nums text-white">
          <Play size={10} fill="currentColor" aria-hidden /> {clock(cover.video.ms)}
        </span>
      ) : null}
      {p.media.length > 1 ? (
        <Layers size={18} className="absolute right-2 top-2 text-white drop-shadow-[0_1px_2px_rgba(0,0,0,.6)]" />
      ) : null}
      {!hideCounts ? (
        <span className="absolute inset-0 hidden items-center justify-center gap-5 bg-black/35 text-sm font-bold text-white group-hover:flex">
          <span className="flex items-center gap-1.5">
            <Heart size={18} fill="currentColor" /> {compactNumber(p.counts.likes)}
          </span>
          <span className="flex items-center gap-1.5">
            <MessageCircle size={18} fill="currentColor" /> {compactNumber(p.counts.replies)}
          </span>
        </span>
      ) : null}
    </Link>
  );
}
