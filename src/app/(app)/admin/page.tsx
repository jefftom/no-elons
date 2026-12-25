import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { Avatar } from "@/components/avatar";
import { EmptyState } from "@/components/feed";
import { PageHeader } from "@/components/page-header";
import { QuoteCard } from "@/components/post-card";
import { RelativeTime } from "@/components/relative-time";
import { requireModerator } from "@/server/auth/viewer";
import { openReports } from "@/server/services/moderation";
import { getSignupMode } from "@/server/services/signups";
import { ruleTitle } from "@/lib/rules";
import { DismissForm, RemoveClubForm, RemovePostForm, RemoveTodayForm, SuspendForm } from "./mod-forms";
import { ReportedToday } from "./reported-today";
import { SignupModeForm } from "./signup-mode-form";

export const metadata = { title: "Moderation" };

export default async function AdminPage({ searchParams }: { searchParams: Promise<{ cursor?: string }> }) {
  const mod = await requireModerator();
  const cursor = (await searchParams).cursor ?? null;
  const [{ items, nextCursor }, mode] = await Promise.all([openReports(mod.id, cursor), mod.role === "admin" ? getSignupMode() : null]);
  return (
    <>
      <PageHeader title="Moderation queue" subtitle="Most urgent first, then longest waiting. Everything you do here is published" />
      {mode ? <SignupModeForm mode={mode} /> : null}
      {!items.length ? (
        <EmptyState title="Queue's clear" icon={<ShieldCheck />}>
          No open reports. Go touch grass. 🌱
        </EmptyState>
      ) : (
        <ul className="divide-y divide-line">
          {items.map((r) => (
            <li key={r.id} className="px-4 py-4">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                {r.urgent ? <span className="rounded-full bg-danger px-2 py-0.5 font-bold text-white">Urgent</span> : null}
                <span className="rounded-full bg-danger/10 px-2 py-0.5 font-bold text-danger">{ruleTitle(r.rule)}</span>
                {r.sameTargetCount > 1 ? <span className="rounded-full bg-surface-2 px-2 py-0.5 font-semibold">{r.sameTargetCount} reports</span> : null}
                <span className="text-muted">
                  reported by {r.reporter ? `@${r.reporter.username}` : "a deleted account"} · <RelativeTime date={r.createdAt} />
                </span>
              </div>
              {r.details ? <p dir="auto" className="mt-2 rounded-xl bg-surface-2 px-3 py-2 text-sm">“{r.details}”</p> : null}
              <div className="mt-3 flex items-center gap-2">
                <Avatar user={r.subject} size={28} />
                <Link href={`/admin/user/${r.subject.username}`} className="font-semibold hover:underline">
                  @{r.subject.username}
                </Link>
                {r.subject.suspended ? <span className="text-xs font-bold text-danger">SUSPENDED</span> : null}
              </div>
              {r.club ? (
                <div className="mt-2 rounded-xl border border-line px-3.5 py-2.5 text-[15px]">
                  {r.club.removed ? <p className="text-xs font-bold text-danger">Already removed</p> : null}
                  <p>
                    <Link href={`/admin/club/${r.club.handle}`} className="font-bold hover:underline">
                      <bdi>{r.club.name}</bdi>
                    </Link>{" "}
                    <span className="text-sm text-muted">Club, run by @{r.subject.username}</span>
                  </p>
                  {[r.club.about, r.club.rules].filter(Boolean).map((text, i) => (
                    <p key={i} dir="auto" className="mt-1 whitespace-pre-wrap text-sm">
                      {text}
                    </p>
                  ))}
                </div>
              ) : null}
              {r.today ? (
                <div className="mt-2">
                  <ReportedToday today={r.today} />
                </div>
              ) : null}
              {r.post ? (
                <div className="mt-2">
                  {r.post.state === "removed" ? <p className="text-xs font-bold text-danger">Already removed</p> : null}
                  <QuoteCard quote={r.post} />
                </div>
              ) : null}
              <div className="mt-3 flex flex-col gap-2">
                {r.post && r.post.state !== "removed" ? (
                  <details className="rounded-xl border border-line">
                    <summary className="cursor-pointer px-3 py-2 text-sm font-semibold text-danger">Remove this post…</summary>
                    <div className="px-3 pb-3">
                      <RemovePostForm postId={r.post.id} defaultRule={r.rule} />
                    </div>
                  </details>
                ) : null}
                {r.today && r.today.state !== "removed" ? (
                  <details className="rounded-xl border border-line">
                    <summary className="cursor-pointer px-3 py-2 text-sm font-semibold text-danger">Remove this from Today…</summary>
                    <div className="px-3 pb-3">
                      <RemoveTodayForm todayId={r.today.item.id} defaultRule={r.rule} />
                    </div>
                  </details>
                ) : null}
                {r.club && !r.club.removed ? (
                  <details className="rounded-xl border border-line">
                    <summary className="cursor-pointer px-3 py-2 text-sm font-semibold text-danger">Remove this club…</summary>
                    <div className="px-3 pb-3">
                      <RemoveClubForm handle={r.club.handle} defaultRule={r.rule} />
                    </div>
                  </details>
                ) : null}
                {!r.subject.suspended ? (
                  <details className="rounded-xl border border-line">
                    <summary className="cursor-pointer px-3 py-2 text-sm font-semibold text-danger">Suspend @{r.subject.username}…</summary>
                    <div className="px-3 pb-3">
                      <SuspendForm userId={r.subject.id} defaultRule={r.rule} />
                    </div>
                  </details>
                ) : null}
                <DismissForm reportId={r.id} />
              </div>
            </li>
          ))}
        </ul>
      )}
      {nextCursor ? (
        <div className="px-4 py-5 text-center">
          <Link href={`/admin?cursor=${nextCursor}`} className="btn-outline">
            More reports
          </Link>
        </div>
      ) : null}
    </>
  );
}
