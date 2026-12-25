import Link from "next/link";
import { Clapperboard } from "lucide-react";

/** No videos to watch, and something to do about it. */
export function WatchEmpty({ following = false, person, unavailable = false }: { following?: boolean; person?: string; unavailable?: boolean }) {
  return (
    <main className="fixed inset-0 flex flex-col items-center justify-center bg-[#0b0a0e] px-8 text-center text-white">
      <Clapperboard size={34} className="text-white/60" />
      <h1 className="mt-4 font-display text-3xl font-extrabold tracking-tight">{person || unavailable ? "Nothing to watch here" : "No videos yet"}</h1>
      <p className="mt-2 max-w-xs text-white/75">
        {unavailable ? "That profile isn’t available." : person ? `When @${person} posts a video, you can watch it here.` : following ? "When someone you follow posts a video, you can watch it here." : "Be the first: add a video to a post."}
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        {following ? (
          <Link href="/watch/everyone" replace className="btn h-11 bg-white px-5 text-[#18141d] hover:bg-white/90">
            Watch everyone’s
          </Link>
        ) : null}
        <Link href={person ? `/@${person}` : "/"} className={`btn h-11 px-5 ${following ? "bg-white/15 hover:bg-white/25" : "bg-white text-[#18141d] hover:bg-white/90"}`}>
          {person ? `@${person}’s profile` : "Home"}
        </Link>
      </div>
    </main>
  );
}
