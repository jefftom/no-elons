"use client";

import { useTransition } from "react";
import { followTopicAction } from "@/app/actions/feed";

/** Follow a hashtag, so posts with it join your Home. */
export function TopicButton({ tag, following }: { tag: string; following: boolean }) {
  const [pending, startTransition] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      aria-pressed={following}
      title={following ? `Take #${tag} out of your Home` : `Add posts tagged #${tag} to your Home`}
      onClick={() =>
        startTransition(async () => {
          const res = await followTopicAction(tag, !following);
          if (!res.ok) alert(res.error);
        })
      }
      className={`${following ? "btn-outline" : "btn-ink"} shrink-0`}
    >
      {following ? "Following" : "Follow"}
    </button>
  );
}
