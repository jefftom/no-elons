import Link from "next/link";
import { ruleTitle } from "@/lib/rules";
import type { ModerationLogEntry } from "@/server/services/moderation";
import { FullTime } from "./relative-time";

const ACTION_LABEL: Record<ModerationLogEntry["action"], string> = {
  remove_post: "Post removed",
  restore_post: "Post restored",
  suspend_user: "Account suspended",
  unsuspend_user: "Suspension lifted",
  dismiss_report: "Report dismissed",
  grant_role: "Staff role given",
  revoke_role: "Staff role removed",
  change_signups: "Who can join",
  remove_club: "Club removed",
  restore_club: "Club restored",
  remove_today: "Removed from Today",
  restore_today: "Put back in Today",
  club_take_out_post: "Post taken out of a club",
  club_put_back_post: "Post put back in a club",
  club_remove_member: "Someone removed from a club",
  club_let_back_in: "Someone let back into a club",
  club_add_mod: "New club mod",
  club_remove_mod: "Club mod stepped down",
  club_new_owner: "New club owner",
};

const ACTION_STYLE: Record<ModerationLogEntry["action"], string> = {
  remove_post: "bg-danger/10 text-danger",
  suspend_user: "bg-danger/10 text-danger",
  restore_post: "bg-repost-soft text-repost",
  unsuspend_user: "bg-repost-soft text-repost",
  dismiss_report: "bg-surface-2 text-muted",
  grant_role: "bg-accent-soft text-accent",
  revoke_role: "bg-accent-soft text-accent",
  change_signups: "bg-accent-soft text-accent",
  remove_club: "bg-danger/10 text-danger",
  restore_club: "bg-repost-soft text-repost",
  remove_today: "bg-danger/10 text-danger",
  restore_today: "bg-repost-soft text-repost",
  club_take_out_post: "bg-danger/10 text-danger",
  club_put_back_post: "bg-repost-soft text-repost",
  club_remove_member: "bg-danger/10 text-danger",
  club_let_back_in: "bg-repost-soft text-repost",
  club_add_mod: "bg-accent-soft text-accent",
  club_remove_mod: "bg-accent-soft text-accent",
  club_new_owner: "bg-accent-soft text-accent",
};

type Props = {
  items: ModerationLogEntry[];
  /** Leaves out the club's name, for a page that's only about that club. */
  inClub?: boolean;
  /** You run the club, so you get a link to what was taken out. It isn't public: it would point a crowd at someone. */
  staff?: boolean;
};

/** Entries from the public moderation log. */
export function ModerationLog({ items, inClub = false, staff = false }: Props) {
  return (
    <ol className="divide-y divide-line">
      {items.map((a) => (
        <li key={a.id} className="px-4 py-3">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${ACTION_STYLE[a.action]}`}>{ACTION_LABEL[a.action]}</span>
            {a.subjectUsername ? <span className="font-semibold">@{a.subjectUsername}</span> : null}
            {a.rule ? <span className="text-muted">· {ruleTitle(a.rule)}</span> : null}
            <FullTime date={a.createdAt} className="ml-auto text-xs text-muted" />
          </div>
          {a.club && !inClub ? (
            <p className="mt-1 text-sm text-muted">
              {a.club.name ? (
                <Link href={`/clubs/${a.club.handle}`} className="link">
                  <bdi>{a.club.name}</bdi>
                </Link>
              ) : (
                `/clubs/${a.club.handle}`
              )}
            </p>
          ) : null}
          {a.publicNote ? (
            <p dir="auto" className="mt-1.5 text-[15px]">
              {a.publicNote}
            </p>
          ) : null}
          {a.postId && (a.action === "restore_post" || (staff && a.action === "club_take_out_post")) ? (
            <Link href={`/p/${a.postId}`} className="mt-1 inline-block text-sm link">
              View post
            </Link>
          ) : null}
        </li>
      ))}
    </ol>
  );
}
