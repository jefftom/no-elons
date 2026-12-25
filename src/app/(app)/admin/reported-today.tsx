import { TodayCard } from "@/components/today/card";
import { ruleTitle } from "@/lib/rules";
import { timeLeft } from "@/lib/today";
import type { ModeratedToday } from "@/server/services/today";

/** Something from Today as a moderator sees it: all of it, with what its author said about it. */
export function ReportedToday({ today: { item, state } }: { today: ModeratedToday }) {
  return (
    <div className="flex gap-3.5">
      <div className="aspect-[9/16] w-40 shrink-0 overflow-hidden rounded-xl">
        <TodayCard item={item} />
      </div>
      <div className="min-w-0 text-sm">
        <p className={`font-bold ${state === "removed" ? "text-danger" : ""}`}>
          {state === "removed" ? `Removed for: ${ruleTitle(item.removedFor)}` : state === "gone" ? "Already gone. Only moderators can see it now" : timeLeft(item.expiresAt)}
        </p>
        <dl className="mt-1.5 flex flex-col gap-1.5 text-muted">
          <div>
            <dt className="inline font-semibold">Content warning: </dt>
            <dd dir="auto" className="inline break-words">{item.contentWarning ?? "none"}</dd>
          </div>
          {item.photo?.alt ? (
            <div>
              <dt className="inline font-semibold">Description: </dt>
              <dd dir="auto" className="inline break-words">{item.photo.alt}</dd>
            </div>
          ) : null}
        </dl>
      </div>
    </div>
  );
}
