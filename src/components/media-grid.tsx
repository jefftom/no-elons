"use client";

import { useRef, useState } from "react";
import type { MediaView } from "@/server/views";
import { Lightbox, morph, type PhotoPost } from "./lightbox";

type TileProps = {
  m: MediaView;
  label: string;
  onOpen: () => void;
  className?: string;
  priority?: boolean;
  aspectRatio?: number;
};

/** Still a real link to the image, so ⌘-click and "copy image address" do what you'd expect. */
function Tile({ m, label, onOpen, className = "", priority = false, aspectRatio }: TileProps) {
  return (
    <a
      href={m.url}
      target="_blank"
      rel="noopener"
      data-photo={m.id}
      aria-label={m.alt ? undefined : label}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        onOpen();
      }}
      className={`group pointer-events-auto relative block cursor-zoom-in overflow-hidden ${className}`}
      style={{ backgroundColor: m.color, aspectRatio }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={m.url}
        alt={m.alt}
        width={m.width}
        height={m.height}
        loading={priority ? "eager" : "lazy"}
        decoding="async"
        className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.015]"
      />
      {m.alt ? (
        <span
          title={m.alt}
          className="absolute bottom-2 left-2 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-white"
        >
          ALT
        </span>
      ) : null}
    </a>
  );
}

/** Twitter-style 1–4 photo layouts. Tap one for the full-screen viewer. */
export function MediaGrid({ media, post }: { media: MediaView[]; post: PhotoPost }) {
  const [open, setOpen] = useState<number | null>(null);
  const grid = useRef<HTMLDivElement>(null);
  if (!media.length) return null;

  const tileImage = (i: number) => grid.current?.querySelector<HTMLElement>(`[data-photo="${media[i]?.id}"] img`) ?? null;
  const viewerImage = () => document.querySelector<HTMLElement>("dialog.lightbox [data-current] img");
  const tile = (i: number) => ({
    m: media[i],
    label: `Photo ${i + 1} of ${media.length}, no description`,
    onOpen: () => morph(tileImage(i), () => setOpen(i), viewerImage),
  });

  let layout: string;
  let tiles: React.ReactNode;
  if (media.length === 1) {
    // Clamp extreme aspect ratios: between 4:5 portrait and ~2:1 landscape.
    const ratio = Math.min(Math.max(media[0].width / media[0].height, 0.8), 2);
    layout = "";
    tiles = <Tile {...tile(0)} className="max-h-[560px] w-full" aspectRatio={ratio} priority />;
  } else {
    // Two side by side; with three, the first is tall; four make a square of squares.
    layout = `grid aspect-[16/10] grid-cols-2 gap-0.5 ${media.length > 2 ? "grid-rows-2" : ""}`;
    tiles = media
      .slice(0, 4)
      .map((m, i) => <Tile key={m.id} {...tile(i)} className={media.length === 3 && i === 0 ? "row-span-2" : ""} />);
  }

  return (
    <>
      <div ref={grid} className={`mt-3 overflow-hidden rounded-2xl border border-line ${layout}`}>
        {tiles}
      </div>
      {open !== null ? (
        <Lightbox media={media} start={open} post={post} onClose={(at) => morph(viewerImage(), () => setOpen(null), () => tileImage(at))} />
      ) : null}
    </>
  );
}
