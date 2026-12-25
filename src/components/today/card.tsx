import { paperBackground, type Paper } from "@/lib/today";
import { charCount } from "@/lib/text";
import { PostBody } from "../post-body";

type Props = {
  item: { body: string; paper: Paper; photo: { url: string; alt: string; color: string } | null };
  /** Shown instead of a picture that hasn't been described or isn't there yet, while writing one. */
  placeholder?: string;
  /** Leaves room under a caption for the buttons in the viewer. */
  room?: boolean;
};

// Sizes are a share of the card's width (cqw), so the words break in the same places in a small preview as on a full screen.
const size = (n: number) => (n <= 50 ? "text-[8.7cqw] leading-[1.15]" : n <= 110 ? "text-[6.7cqw] leading-tight" : "text-[5.4cqw] leading-snug");

/** One thing in Today, filling whatever it's put in. The whole photo always shows: we never crop it. */
export function TodayCard({ item, placeholder, room = false }: Props) {
  const { photo, body } = item;
  const words = "break-words [&_.link]:text-white [&_.link]:underline";
  if (!photo) {
    return (
      <div className="@container flex h-full w-full items-center justify-center overflow-hidden text-white" style={{ background: paperBackground(item.paper) }}>
        {body ? (
          <PostBody body={body} className={`${words} max-w-full px-[7cqw] text-center font-display font-extrabold ${size(charCount(body))}`} />
        ) : (
          <p className="px-[7cqw] text-center font-display text-[8.7cqw] font-extrabold leading-[1.15] text-white/75">{placeholder}</p>
        )}
      </div>
    );
  }
  return (
    <div className="@container relative h-full w-full overflow-hidden" style={{ background: `color-mix(in oklab, ${photo.color} 35%, #0b0a0e)` }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={photo.url} alt={photo.alt} draggable={false} className="h-full w-full object-contain" />
      {body ? (
        <div className={`absolute inset-x-0 bottom-0 bg-linear-to-t from-black/85 via-black/65 to-transparent px-[5cqw] pt-[16cqw] text-white ${room ? "pb-20" : "pb-[5cqw]"}`}>
          <PostBody body={body} className={`${words} text-[4.4cqw] font-semibold leading-snug [text-shadow:0_1px_3px_rgb(0_0_0/0.6)]`} />
        </div>
      ) : null}
    </div>
  );
}
