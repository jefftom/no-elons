import { Globe } from "lucide-react";
import type { LinkView } from "@/server/views";

/** Landscape pictures get the banner layout; squares and logos sit to the side. Matches storeLinkImage(). */
const isBanner = (image: NonNullable<LinkView["image"]>) => image.width / image.height >= 1.3;

function Picture({ image, className }: { image: NonNullable<LinkView["image"]>; className: string }) {
  return (
    // Decorative: the title right next to it says what the link is.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={image.url}
      width={image.width}
      height={image.height}
      alt=""
      loading="lazy"
      className={`object-cover ${className}`}
      style={{ backgroundColor: image.color }}
    />
  );
}

function Host({ host }: { host: string }) {
  return (
    <span className="flex items-center gap-1.5 text-[13px] text-muted">
      <Globe size={13} className="shrink-0" aria-hidden />
      <span className="truncate">{host}</span>
    </span>
  );
}

/** The card under a post that links somewhere. It opens exactly the site it names. */
export function LinkCard({ link }: { link: LinkView }) {
  const banner = link.image && isBanner(link.image);
  return (
    <a
      href={link.url}
      target="_blank"
      rel="noopener noreferrer nofollow ugc"
      data-link-card
      className={`pointer-events-auto relative mt-3 overflow-hidden rounded-2xl border border-line transition-colors hover:bg-surface-2/60 ${banner ? "block" : "flex"}`}
    >
      {link.image ? (
        <Picture image={link.image} className={banner ? "aspect-[1.91/1] w-full border-b border-line" : "min-h-[104px] w-[104px] shrink-0 self-stretch border-r border-line"} />
      ) : null}
      <span className={`block min-w-0 flex-1 px-3.5 py-2.5 ${banner ? "" : "self-center"}`}>
        <Host host={link.host} />
        <span className="mt-0.5 line-clamp-2 text-[15px] font-bold leading-snug [overflow-wrap:anywhere]">{link.title}</span>
        {link.description ? (
          <span className={`mt-0.5 text-sm leading-snug text-muted [overflow-wrap:anywhere] ${link.image && !banner ? "line-clamp-1" : "line-clamp-2"}`}>
            {link.description}
          </span>
        ) : null}
      </span>
    </a>
  );
}

/** One line of it, for inside a quoted post, which is already a link itself. */
export function LinkLine({ link }: { link: LinkView }) {
  return (
    <span className="flex items-center gap-3 border-t border-line px-3.5 py-2.5">
      {link.image ? <Picture image={link.image} className="size-10 shrink-0 rounded-lg" /> : null}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-bold">{link.title}</span>
        <Host host={link.host} />
      </span>
    </span>
  );
}

export function LinkCardLoading() {
  return (
    <div role="status" className="mt-3 flex animate-pulse items-center gap-3 rounded-2xl border border-line px-3.5 py-3">
      <span className="size-10 shrink-0 rounded-lg bg-surface-3" />
      <span className="flex-1">
        <span className="block h-3 w-1/3 rounded bg-surface-3" />
        <span className="mt-2 block h-3 w-2/3 rounded bg-surface-3" />
      </span>
      <span className="sr-only">Loading link preview…</span>
    </div>
  );
}
