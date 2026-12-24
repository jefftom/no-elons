"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { ArrowUp } from "lucide-react";
import type { NewPosts } from "@/server/services/feeds";
import { Avatar } from "./avatar";

const EVERY_MS = 45_000;

/**
 * "3 new posts". Tells you there's more and then waits: the timeline never
 * moves under you while you're reading. Only polls while the tab is visible.
 */
export function NewPostsPill({ query, since, hideCounts }: { query: string; since: string; hideCounts: boolean }) {
  const router = useRouter();
  const [found, setFound] = useState<(NewPosts & { since: string }) | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    let alive = true;
    let checkedAt = 0;
    const check = async () => {
      if (document.hidden) return;
      checkedAt = Date.now();
      try {
        const res = await fetch(`/api/feed/new?${query}&since=${since}`);
        if (res.ok && alive) setFound({ ...((await res.json()) as NewPosts), since });
      } catch {
        /* offline: try again next time */
      }
    };
    // Soon after arriving too: Back can restore a page that's been sitting for a while.
    const first = setTimeout(check, 4_000);
    const timer = setInterval(check, EVERY_MS);
    const onVisible = () => {
      if (!document.hidden && Date.now() - checkedAt > EVERY_MS / 3) check();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      clearTimeout(first);
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [query, since]);

  // An answer about an older "newest post" says nothing about this one.
  const news = found?.since === since && found.count > 0 ? found : null;
  const label = !news ? "" : hideCounts ? "New posts" : `${news.count}${news.more ? "+" : ""} new ${news.count === 1 ? "post" : "posts"}`;

  return (
    <div role="status" className="pointer-events-none sticky top-[90px] z-10 flex h-0 justify-center">
      {news ? (
        <button
          type="button"
          data-action="new-posts"
          disabled={pending}
          onClick={() => {
            window.scrollTo({ top: 0 });
            startTransition(() => router.refresh());
          }}
          className="pointer-events-auto flex h-9 -translate-y-1/2 animate-[drop_.25s_ease-out] items-center gap-2 rounded-full bg-accent pl-3 pr-4 text-sm font-bold text-accent-ink shadow-card transition-colors hover:bg-accent-hover disabled:opacity-70"
        >
          <ArrowUp size={16} aria-hidden />
          <span className="flex -space-x-1.5" aria-hidden>
            {news.people.map((p) => (
              <Avatar key={p.id} user={p} size={22} className="ring-2 ring-accent" />
            ))}
          </span>
          {label}
        </button>
      ) : null}
    </div>
  );
}
