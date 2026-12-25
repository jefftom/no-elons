/**
 * Moderation with receipts.
 *
 * Members report posts or accounts against a specific rule. Moderators act
 * from a queue. Every action is written to `moderation_actions`, which is
 * rendered publicly at /transparency — that log *is* the product promise
 * "no owner override" made concrete.
 */
import { and, asc, count, desc, eq, gt, gte, inArray, isNotNull, isNull, lt, ne, sql } from "drizzle-orm";
import { RULE_CODES, rulePriority, URGENT } from "@/lib/rules";
import { isUuid } from "@/lib/ids";
import { firstError, reportSchema } from "@/lib/validation";
import { db, type Executor } from "../db";
import { clubMembers, clubs, invites, moderationActions, posts, reports, sessions, todayPosts, users } from "../db/schema";
import { sendEmail, type Email } from "../email";
import { urgentReportEmail } from "../email/messages";
import { AppError } from "../errors";
import { toUserSummary, type PostView, type UserSummary } from "../views";
import { hydratePosts } from "./hydration";
import { todayForModerators, type ModeratedToday } from "./today";

function isModerator(role: string) {
  return role === "moderator" || role === "admin";
}

async function requireModeratorRow(moderatorId: string) {
  const [mod] = await db.select().from(users).where(eq(users.id, moderatorId));
  if (!mod || !isModerator(mod.role) || mod.suspendedAt) throw new AppError("Moderators only.", "forbidden");
  return mod;
}

export async function reportContent(
  reporterId: string,
  target: { postId?: string | null; userId?: string | null; clubId?: string | null; todayId?: string | null },
  input: { rule: string; details: string },
): Promise<{ urgent: boolean }> {
  const parsed = reportSchema.safeParse(input);
  if (!parsed.success) throw new AppError(firstError(parsed.error));

  let subjectUserId = target.userId ?? null;
  let postId: string | null = null;
  let clubId: string | null = null;
  let todayId: string | null = null;
  if (target.todayId) {
    const [today] = await db.select({ id: todayPosts.id, authorId: todayPosts.authorId }).from(todayPosts).where(eq(todayPosts.id, target.todayId));
    if (!today) throw new AppError("That has already gone. You can still report the account, from their profile.", "not_found");
    todayId = today.id;
    subjectUserId = today.authorId;
  } else if (target.postId) {
    const [post] = await db.select({ id: posts.id, authorId: posts.authorId, repostOfId: posts.repostOfId }).from(posts).where(eq(posts.id, target.postId));
    if (!post) throw new AppError("That post doesn't exist.", "not_found");
    if (post.repostOfId) {
      const [original] = await db.select({ id: posts.id, authorId: posts.authorId }).from(posts).where(eq(posts.id, post.repostOfId));
      if (!original) throw new AppError("That post doesn't exist.", "not_found");
      postId = original.id;
      subjectUserId = original.authorId;
    } else {
      postId = post.id;
      subjectUserId = post.authorId;
    }
  }
  if (!postId && !todayId && target.clubId) {
    const [club] = await db.select({ id: clubs.id, ownerId: clubMembers.userId }).from(clubs).leftJoin(clubMembers, and(eq(clubMembers.clubId, clubs.id), eq(clubMembers.role, "owner"))).where(and(eq(clubs.id, target.clubId), isNull(clubs.removedAt)));
    if (!club) throw new AppError("That club doesn't exist.", "not_found");
    if (!club.ownerId) throw new AppError("Nobody runs this club any more. Report the post that breaks the rules instead.");
    if (club.ownerId === reporterId) throw new AppError("You can't report your own club.");
    clubId = club.id;
    subjectUserId = club.ownerId;
  }
  if (!subjectUserId) throw new AppError("Nothing to report.");
  if (!postId && !clubId && !todayId) {
    const [exists] = await db.select({ id: users.id }).from(users).where(eq(users.id, subjectUserId));
    if (!exists) throw new AppError("That account doesn't exist.", "not_found");
  }
  if (subjectUserId === reporterId) throw new AppError("You can't report yourself.");

  await db.insert(reports).values({
    reporterId,
    postId,
    clubId,
    todayId,
    subjectUserId,
    rule: parsed.data.rule,
    priority: rulePriority(parsed.data.rule),
    details: parsed.data.details,
  });
  return { urgent: rulePriority(parsed.data.rule) === URGENT };
}

const ALERT_WINDOW_MS = 15 * 60_000;

/**
 * Emails the moderators about an urgent report. Only the first in each quarter
 * of an hour does, so false reports can't bury their inboxes. The windows are
 * fixed, so a steady stream of them can't keep a real one quiet for longer.
 */
export async function alertModerators({ send = sendEmail, now = new Date() }: { send?: (email: Email) => Promise<void>; now?: Date } = {}): Promise<void> {
  const windowStart = new Date(Math.floor(now.getTime() / ALERT_WINDOW_MS) * ALERT_WINDOW_MS);
  const [{ n }] = await db.select({ n: count() }).from(reports).where(and(eq(reports.priority, URGENT), gte(reports.createdAt, windowStart)));
  if (n !== 1) return;
  const staff = await db
    .select({ email: users.email, username: users.username })
    .from(users)
    .where(and(ne(users.role, "user"), isNull(users.suspendedAt), isNotNull(users.emailVerifiedAt)));
  const results = await Promise.allSettled(staff.map((s) => send(urgentReportEmail(s))));
  for (const r of results) if (r.status === "rejected") console.error("[urgent report] couldn't email a moderator:", (r.reason as Error).message);
}

export type ReportView = {
  id: string;
  rule: string;
  urgent: boolean;
  details: string;
  createdAt: Date;
  reporter: UserSummary | null;
  subject: UserSummary & { suspended: boolean };
  post: PostView | null;
  today: ModeratedToday | null;
  /** Set when it's about a whole club. The subject is then its owner. */
  club: { handle: string; name: string; about: string; rules: string; removed: boolean } | null;
  /** How many open reports exist for the same target (dupes are grouped in the UI). */
  sameTargetCount: number;
};

/** Where a page of the queue ends: "<priority>.<report id>". */
export function parseQueueCursor(value: unknown): { priority: number; id: string } | null {
  const [priority, id] = typeof value === "string" ? value.split(".") : [];
  return /^[1-3]$/.test(priority ?? "") && isUuid(id) ? { priority: Number(priority), id } : null;
}

/** Most urgent first, then whoever has waited longest. */
export async function openReports(moderatorId: string, cursor: string | null, limit = 30): Promise<{ items: ReportView[]; nextCursor: string | null }> {
  await requireModeratorRow(moderatorId);
  const after = parseQueueCursor(cursor);
  const rows = await db
    .select()
    .from(reports)
    .where(and(eq(reports.status, "open"), after ? sql`(${reports.priority}, ${reports.id}) > (${after.priority}, ${after.id}::uuid)` : undefined))
    .orderBy(asc(reports.priority), asc(reports.id))
    .limit(limit + 1);
  const slice = rows.slice(0, limit);
  const userIds = [...new Set(slice.flatMap((r) => [r.subjectUserId, r.reporterId]).filter((x): x is string => !!x))];
  const people = userIds.length ? await db.select().from(users).where(inArray(users.id, userIds)) : [];
  const byId = new Map(people.map((u) => [u.id, u]));
  // Moderators see reported content even if they've blocked the author or it's already removed.
  const views = await hydratePosts(
    slice.map((r) => r.postId).filter((x): x is string => !!x),
    moderatorId,
    { hidden: new Set(), reveal: true },
  );
  const todays = await todayForModerators(slice.map((r) => r.todayId).filter((x): x is string => !!x));
  const clubIds = slice.map((r) => r.clubId).filter((x): x is string => !!x);
  const reported = clubIds.length ? await db.select().from(clubs).where(inArray(clubs.id, clubIds)) : [];
  const clubById = new Map(reported.map((c) => [c.id, { handle: c.handle, name: c.name, about: c.about, rules: c.rules, removed: !!c.removedAt }]));
  const counts = await db
    .select({ subject: reports.subjectUserId, postId: reports.postId, clubId: reports.clubId, todayId: reports.todayId, n: count() })
    .from(reports)
    .where(eq(reports.status, "open"))
    .groupBy(reports.subjectUserId, reports.postId, reports.clubId, reports.todayId);
  const countFor = (r: (typeof slice)[number]) =>
    counts.find((c) => c.subject === r.subjectUserId && c.postId === r.postId && c.clubId === r.clubId && c.todayId === r.todayId)?.n ?? 1;

  const items: ReportView[] = [];
  for (const r of slice) {
    const subject = byId.get(r.subjectUserId);
    if (!subject) continue;
    const reporter = r.reporterId ? byId.get(r.reporterId) : null;
    items.push({
      id: r.id,
      rule: r.rule,
      urgent: r.priority === URGENT,
      details: r.details,
      createdAt: r.createdAt,
      reporter: reporter ? toUserSummary(reporter) : null,
      subject: { ...toUserSummary(subject), suspended: !!subject.suspendedAt },
      post: r.postId ? (views.get(r.postId) ?? null) : null,
      today: (r.todayId && todays.get(r.todayId)) || null,
      club: (r.clubId && clubById.get(r.clubId)) || null,
      sameTargetCount: countFor(r),
    });
  }
  const last = slice.at(-1);
  return { items, nextCursor: rows.length > limit && last ? `${last.priority}.${last.id}` : null };
}

export async function openReportCount(): Promise<number> {
  const [row] = await db.select({ n: count() }).from(reports).where(eq(reports.status, "open"));
  return row?.n ?? 0;
}

function assertRule(rule: string) {
  if (!(RULE_CODES as readonly string[]).includes(rule)) throw new AppError("Pick the rule that was broken.");
}

export async function removePost(moderatorId: string, postId: string, rule: string, publicNote: string): Promise<void> {
  await requireModeratorRow(moderatorId);
  assertRule(rule);
  await db.transaction(async (tx) => {
    const [post] = await tx
      .update(posts)
      .set({ removedAt: new Date(), removalRule: rule })
      .where(and(eq(posts.id, postId), sql`${posts.removedAt} is null`))
      .returning();
    if (!post) throw new AppError("That post is already removed or doesn't exist.", "conflict");
    const [author] = await tx.select({ username: users.username }).from(users).where(eq(users.id, post.authorId));
    await tx
      .update(reports)
      .set({ status: "actioned", resolvedAt: new Date(), resolvedById: moderatorId })
      .where(and(eq(reports.postId, postId), eq(reports.status, "open")));
    await tx.insert(moderationActions).values({
      moderatorId,
      action: "remove_post",
      postId,
      subjectUserId: post.authorId,
      subjectUsername: author?.username ?? "unknown",
      rule,
      publicNote: publicNote.trim().slice(0, 500),
    });
  });
}

export async function restorePost(moderatorId: string, postId: string, publicNote: string): Promise<void> {
  await requireModeratorRow(moderatorId);
  await db.transaction(async (tx) => {
    const [post] = await tx
      .update(posts)
      .set({ removedAt: null, removalRule: null })
      .where(and(eq(posts.id, postId), sql`${posts.removedAt} is not null`))
      .returning();
    if (!post) throw new AppError("That post isn't removed.", "conflict");
    const [author] = await tx.select({ username: users.username }).from(users).where(eq(users.id, post.authorId));
    await tx.insert(moderationActions).values({
      moderatorId,
      action: "restore_post",
      postId,
      subjectUserId: post.authorId,
      subjectUsername: author?.username ?? "unknown",
      publicNote: publicNote.trim().slice(0, 500),
    });
  });
}

/** Take something out of Today. Its author sees that it was removed and why, until it would have gone anyway. */
export async function removeToday(moderatorId: string, todayId: string, rule: string, publicNote: string): Promise<void> {
  await requireModeratorRow(moderatorId);
  assertRule(rule);
  await db.transaction(async (tx) => {
    const [today] = await tx
      .update(todayPosts)
      .set({ removedAt: new Date(), removalRule: rule })
      .where(and(eq(todayPosts.id, todayId), isNull(todayPosts.removedAt)))
      .returning();
    if (!today) throw new AppError("That's already removed, or it has gone.", "conflict");
    await tx
      .update(reports)
      .set({ status: "actioned", resolvedAt: new Date(), resolvedById: moderatorId })
      .where(and(eq(reports.todayId, todayId), eq(reports.status, "open")));
    await logToday(tx, "remove_today", { moderatorId, authorId: today.authorId, rule, publicNote });
  });
}

/** Undo that. It only comes back if its 24 hours aren't up. */
export async function restoreToday(moderatorId: string, todayId: string, publicNote: string): Promise<void> {
  await requireModeratorRow(moderatorId);
  await db.transaction(async (tx) => {
    const [today] = await tx
      .update(todayPosts)
      .set({ removedAt: null, removalRule: null })
      .where(and(eq(todayPosts.id, todayId), isNotNull(todayPosts.removedAt)))
      .returning();
    if (!today) throw new AppError("That isn't removed.", "conflict");
    await logToday(tx, "restore_today", { moderatorId, authorId: today.authorId, publicNote });
  });
}

async function logToday(tx: Executor, action: "remove_today" | "restore_today", { moderatorId, authorId, rule, publicNote }: { moderatorId: string; authorId: string; rule?: string; publicNote: string }) {
  const [author] = await tx.select({ username: users.username }).from(users).where(eq(users.id, authorId));
  await tx.insert(moderationActions).values({
    moderatorId,
    action,
    subjectUserId: authorId,
    subjectUsername: author?.username ?? "unknown",
    rule,
    publicNote: publicNote.trim().slice(0, 500),
  });
}

export async function suspendUser(moderatorId: string, userId: string, rule: string, publicNote: string): Promise<void> {
  const mod = await requireModeratorRow(moderatorId);
  assertRule(rule);
  if (userId === moderatorId) throw new AppError("You can't suspend yourself.");
  await db.transaction(async (tx) => {
    const [target] = await tx.select().from(users).where(eq(users.id, userId));
    if (!target) throw new AppError("Account not found.", "not_found");
    if (target.role === "admin" || (target.role === "moderator" && mod.role !== "admin")) {
      throw new AppError("Only an admin can suspend a moderator, and nobody can suspend an admin from here.", "forbidden");
    }
    if (target.suspendedAt) throw new AppError("Already suspended.", "conflict");
    await tx.update(users).set({ suspendedAt: new Date() }).where(eq(users.id, userId));
    await tx.delete(sessions).where(eq(sessions.userId, userId));
    await tx
      .update(reports)
      .set({ status: "actioned", resolvedAt: new Date(), resolvedById: moderatorId })
      // A reported club is still up after its owner is suspended, so that report stays open.
      .where(and(eq(reports.subjectUserId, userId), isNull(reports.clubId), eq(reports.status, "open")));
    await tx.insert(moderationActions).values({
      moderatorId,
      action: "suspend_user",
      subjectUserId: userId,
      subjectUsername: target.username,
      rule,
      publicNote: publicNote.trim().slice(0, 500),
    });
  });
}

export async function unsuspendUser(moderatorId: string, userId: string, publicNote: string): Promise<void> {
  const mod = await requireModeratorRow(moderatorId);
  await db.transaction(async (tx) => {
    const [subject] = await tx.select({ role: users.role }).from(users).where(eq(users.id, userId));
    if (!subject) throw new AppError("Account not found.", "not_found");
    // Mirrors suspendUser: only an admin can reinstate staff.
    if (subject.role !== "user" && mod.role !== "admin") {
      throw new AppError("Only an admin can lift a moderator's suspension.", "forbidden");
    }
    const [target] = await tx
      .update(users)
      .set({ suspendedAt: null })
      .where(and(eq(users.id, userId), sql`${users.suspendedAt} is not null`))
      .returning();
    if (!target) throw new AppError("That account isn't suspended.", "conflict");
    await tx.insert(moderationActions).values({
      moderatorId,
      action: "unsuspend_user",
      subjectUserId: userId,
      subjectUsername: target.username,
      publicNote: publicNote.trim().slice(0, 500),
    });
  });
}

/** Take a whole club down. Its page goes, and its posts lose its name but stay with the people who wrote them. */
export async function removeClub(moderatorId: string, handle: string, rule: string, publicNote: string): Promise<void> {
  await requireModeratorRow(moderatorId);
  assertRule(rule);
  await db.transaction(async (tx) => {
    const [club] = await tx
      .update(clubs)
      .set({ removedAt: new Date(), removalRule: rule })
      .where(and(eq(clubs.handle, handle.toLowerCase()), isNull(clubs.removedAt)))
      .returning();
    if (!club) throw new AppError("That club is already removed or doesn't exist.", "conflict");
    await tx
      .update(reports)
      .set({ status: "actioned", resolvedAt: new Date(), resolvedById: moderatorId })
      .where(and(eq(reports.clubId, club.id), eq(reports.status, "open")));
    await tx.insert(moderationActions).values({ moderatorId, action: "remove_club", clubId: club.id, subjectUsername: "", rule, publicNote: publicNote.trim().slice(0, 500) });
  });
}

export async function restoreClub(moderatorId: string, handle: string, publicNote: string): Promise<void> {
  await requireModeratorRow(moderatorId);
  await db.transaction(async (tx) => {
    const [club] = await tx
      .update(clubs)
      .set({ removedAt: null, removalRule: null })
      .where(and(eq(clubs.handle, handle.toLowerCase()), isNotNull(clubs.removedAt)))
      .returning();
    if (!club) throw new AppError("That club isn't removed.", "conflict");
    await tx.insert(moderationActions).values({ moderatorId, action: "restore_club", clubId: club.id, subjectUsername: "", publicNote: publicNote.trim().slice(0, 500) });
  });
}

/** Dismissals are logged too, but without naming anyone — nobody was found to have broken a rule. */
export async function dismissReport(moderatorId: string, reportId: string): Promise<void> {
  await requireModeratorRow(moderatorId);
  await db.transaction(async (tx) => {
    const [report] = await tx
      .update(reports)
      .set({ status: "dismissed", resolvedAt: new Date(), resolvedById: moderatorId })
      .where(and(eq(reports.id, reportId), eq(reports.status, "open")))
      .returning();
    if (!report) throw new AppError("That report was already handled.", "conflict");
    await tx.insert(moderationActions).values({
      moderatorId,
      action: "dismiss_report",
      subjectUsername: "",
      rule: report.rule,
    });
  });
}

const ROLE_NAMES = { user: "a member", moderator: "a moderator", admin: "an admin" } as const;

/**
 * The only way to change who has moderator powers, and it always shows up in
 * the public log. There's no screen for it: it takes access to the server.
 */
export async function setRole(username: string, role: keyof typeof ROLE_NAMES): Promise<void> {
  await db.transaction(async (tx) => {
    const [user] = await tx.select().from(users).where(eq(users.username, username.toLowerCase())).for("no key update");
    if (!user) throw new AppError(`There's no account called @${username}.`, "not_found");
    if (user.role === role) throw new AppError(`@${user.username} is already ${ROLE_NAMES[role]}.`, "conflict");
    await tx.update(users).set({ role }).where(eq(users.id, user.id));
    // Only admins can invite a group with one link, so theirs stop working.
    if (user.role === "admin") await tx.update(invites).set({ maxUses: sql`${invites.uses}` }).where(and(eq(invites.inviterId, user.id), gt(invites.maxUses, 1)));
    const rank = { user: 0, moderator: 1, admin: 2 };
    await tx.insert(moderationActions).values({
      action: rank[role] > rank[user.role] ? "grant_role" : "revoke_role",
      subjectUserId: user.id,
      subjectUsername: user.username,
      publicNote: `Went from ${ROLE_NAMES[user.role]} to ${ROLE_NAMES[role]}.`,
    });
  });
}

export type ModerationLogEntry = {
  id: string;
  action: (typeof moderationActions.$inferSelect)["action"];
  subjectUsername: string;
  postId: string | null;
  /** The club it happened in, or to. `name` is null once the club has been removed. */
  club: { handle: string; name: string | null } | null;
  rule: string | null;
  publicNote: string;
  createdAt: Date;
};

/** The public log, or one club's part of it. Moderator identities are deliberately omitted. */
export async function transparencyLog(cursor: string | null, { clubId, limit = 50 }: { clubId?: string; limit?: number } = {}): Promise<{ items: ModerationLogEntry[]; nextCursor: string | null }> {
  const rows = await db
    .select({
      id: moderationActions.id,
      action: moderationActions.action,
      subjectUsername: moderationActions.subjectUsername,
      postId: moderationActions.postId,
      rule: moderationActions.rule,
      publicNote: moderationActions.publicNote,
      createdAt: moderationActions.createdAt,
      club: { handle: clubs.handle, name: sql<string | null>`case when ${clubs.removedAt} is null then ${clubs.name} end` },
    })
    .from(moderationActions)
    .leftJoin(clubs, eq(clubs.id, moderationActions.clubId))
    .where(and(clubId ? eq(moderationActions.clubId, clubId) : undefined, cursor ? lt(moderationActions.id, cursor) : undefined))
    .orderBy(desc(moderationActions.id))
    .limit(limit + 1);
  const slice = rows.slice(0, limit);
  return { items: slice, nextCursor: rows.length > limit ? slice[slice.length - 1].id : null };
}

export async function transparencyStats(days = 30) {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const [byAction, byRule, reportsIn] = await Promise.all([
    db
      .select({ action: moderationActions.action, n: count() })
      .from(moderationActions)
      .where(gte(moderationActions.createdAt, since))
      .groupBy(moderationActions.action),
    db
      .select({ rule: moderationActions.rule, n: count() })
      .from(moderationActions)
      .where(and(gte(moderationActions.createdAt, since), inArray(moderationActions.action, ["remove_post", "remove_today", "suspend_user", "remove_club"])))
      .groupBy(moderationActions.rule)
      .orderBy(desc(count())),
    db.select({ n: count() }).from(reports).where(gte(reports.createdAt, since)),
  ]);
  return {
    days,
    reportsReceived: reportsIn[0]?.n ?? 0,
    byAction: Object.fromEntries(byAction.map((r) => [r.action, r.n])) as Record<string, number>,
    byRule: byRule.map((r) => ({ rule: r.rule ?? "other", n: r.n })),
  };
}
