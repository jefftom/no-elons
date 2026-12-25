import Link from "next/link";
import { Hourglass } from "lucide-react";

/** Nothing to show, whatever the reason. It never says which, so it can't be used to find out if someone blocked you. */
export function TodayEmpty({ own = false, everyone = false }: { own?: boolean; everyone?: boolean }) {
  return (
    <main className="fixed inset-0 flex flex-col items-center justify-center bg-[#0b0a0e] px-8 text-center text-white">
      <Hourglass size={34} className="text-white/60" />
      <h1 className="mt-4 font-display text-3xl font-extrabold tracking-tight">Nothing here right now</h1>
      <p className="mt-2 max-w-xs text-white/75">
        {own ? "What you add to Today shows up here, and is gone after 24 hours." : everyone ? "Nobody you follow has anything in Today." : "Whatever was here has gone. Everything in Today does, after 24 hours."}
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <Link href="/" className="btn h-11 bg-white px-5 text-[#18141d] hover:bg-white/90">
          Home
        </Link>
        {own || everyone ? (
          <Link href="/compose/today" className="btn h-11 bg-white/15 px-5 hover:bg-white/25">
            Add to Today
          </Link>
        ) : null}
      </div>
    </main>
  );
}
