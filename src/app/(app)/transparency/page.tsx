import Link from "next/link";
import { Eye } from "lucide-react";
import { EmptyState } from "@/components/feed";
import { ModerationLog } from "@/components/moderation-log";
import { PageHeader } from "@/components/page-header";
import { transparencyLog, transparencyStats } from "@/server/services/moderation";
import { parseCursor } from "@/lib/ids";
import { ruleTitle } from "@/lib/rules";

export const metadata = {
  title: "Transparency log",
  description: "Every moderation action taken on NoElons, published as it happens.",
};

export default async function TransparencyPage({ searchParams }: { searchParams: Promise<{ cursor?: string }> }) {
  const cursor = parseCursor((await searchParams).cursor);
  const [{ items, nextCursor }, stats] = await Promise.all([transparencyLog(cursor), transparencyStats(30)]);
  return (
    <>
      <PageHeader title="Transparency log" subtitle="Every moderation action, in public" />
      <section className="border-b border-line p-4">
        <p className="text-[15px]">
          “No owner override” only means something if you can check. Every removal, suspension, restoration and dismissed report is listed here the moment it happens, and so is every change to who has moderator powers and who can join. What club mods do in their own clubs is here too.
          We don&apos;t say which moderator took an action (to protect them from harassment), but the action is always here.
        </p>
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            { label: "Reports (30d)", n: stats.reportsReceived },
            { label: "Posts removed", n: (stats.byAction.remove_post ?? 0) + (stats.byAction.remove_today ?? 0) },
            { label: "Suspensions", n: stats.byAction.suspend_user ?? 0 },
            { label: "Dismissed", n: stats.byAction.dismiss_report ?? 0 },
          ].map((s) => (
            <div key={s.label} className="card p-3">
              <div className="font-display text-2xl font-black">{s.n}</div>
              <div className="text-xs font-semibold text-muted">{s.label}</div>
            </div>
          ))}
        </div>
        {stats.byRule.length ? (
          <div className="mt-4">
            <h2 className="mb-2 text-sm font-bold">Actions by rule (30 days)</h2>
            <ul className="flex flex-col gap-1.5">
              {stats.byRule.map((r) => {
                const max = Math.max(...stats.byRule.map((x) => x.n));
                return (
                  <li key={r.rule} className="flex items-center gap-3 text-sm">
                    <span className="w-48 shrink-0 truncate">{ruleTitle(r.rule)}</span>
                    <span className="h-2 rounded-full bg-accent" style={{ width: `${Math.max(6, (r.n / max) * 100)}%` }} />
                    <span className="tabular-nums text-muted">{r.n}</span>
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}
      </section>
      {!items.length ? (
        <EmptyState title="Nothing to report (literally)" icon={<Eye />}>
          No moderation actions yet.
        </EmptyState>
      ) : (
        <ModerationLog items={items} />
      )}
      {nextCursor ? (
        <div className="px-4 py-5 text-center">
          <Link href={`/transparency?cursor=${nextCursor}`} className="btn-outline">
            Older entries
          </Link>
        </div>
      ) : null}
    </>
  );
}
