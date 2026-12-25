/**
 * Clubs: a page, members, a timeline of their own, and mods who look after it.
 *
 * Anyone can read a club. Members post and reply in it. What's posted in a club
 * stays with it: it reaches Home through the club, never through following its
 * author (`homeFeed`). A club's mods decide what belongs in the club, not on
 * NoElons: taking a post out leaves it on its author's profile. Whatever they
 * do goes in the public log, like all moderation.
 */
import { and, asc, desc, eq, gt, ilike, inArray, isNotNull, isNull, or, sql, type SQL } from "drizzle-orm";
import { canRemoveMember, runsClub, type ClubRole } from "@/lib/clubs";
import { LIMITS } from "@/lib/limits";
import { clubSchema, firstError, newClubSchema } from "@/lib/validation";
import { db, type Executor } from "../db";
import { clubBans, clubMembers, clubs, moderationActions, posts, users } from "../db/schema";
import { AppError, isUniqueViolation } from "../errors";
import { toPickedSummary, toUserSummary, type UserSummary } from "../views";
import { mustConfirmEmail } from "./email-address";
import { leaveClubEvents } from "./event-rows";

type ClubRow = typeof clubs.$inferSelect;

export type ClubSummary = { id: string; handle: string; name: string; about: string; memberCount: number };

export type ClubView = ClubSummary & {
  rules: string;
  closed: boolean;
  removed: boolean;
  removalRule: string | null;
  createdAt: Date;
  /** Null unless you're in it. */
  membership: { role: ClubRole; inHome: boolean } | null;
  /** Its mods removed you, so you can't rejoin. */
  shutOut: boolean;
};

function toClubSummary(c: ClubRow): ClubSummary {
  return { id: c.id, handle: c.handle, name: c.name, about: c.about, memberCount: c.memberCount };
}

/** A club by its address. One that NoElons' moderators removed is only there for them (`showRemoved`). */
export async function getClub(handle: string, viewerId: string | null, { showRemoved = false } = {}): Promise<ClubView | null> {
  const [club] = await db.select().from(clubs).where(eq(clubs.handle, handle.toLowerCase()));
  if (!club || (club.removedAt && !showRemoved)) return null;
  const mine = (table: typeof clubMembers | typeof clubBans) => and(eq(table.clubId, club.id), eq(table.userId, viewerId!));
  const [[member], [ban]] = viewerId
    ? await Promise.all([db.select().from(clubMembers).where(mine(clubMembers)), db.select().from(clubBans).where(mine(clubBans))])
    : [[], []];
  return {
    ...toClubSummary(club),
    rules: club.rules,
    closed: !!club.closedAt,
    removed: !!club.removedAt,
    removalRule: club.removalRule,
    createdAt: club.createdAt,
    membership: member ? { role: member.role, inHome: member.inHome } : null,
    shutOut: !!ban,
  };
}

export type JoinedClub = ClubSummary & { role: ClubRole; inHome: boolean };

/** The clubs someone is in, by name. Only ever shown to them. */
export async function clubsOf(userId: string): Promise<JoinedClub[]> {
  const rows = await db
    .select({ club: clubs, role: clubMembers.role, inHome: clubMembers.inHome })
    .from(clubMembers)
    .innerJoin(clubs, eq(clubs.id, clubMembers.clubId))
    .where(and(eq(clubMembers.userId, userId), isNull(clubs.removedAt)))
    .orderBy(asc(sql`lower(${clubs.name})`), asc(clubs.id));
  return rows.map((r) => ({ ...toClubSummary(r.club), role: r.role, inHome: r.inHome }));
}

/** Clubs anyone can join, most members first. A search looks at names, addresses and what they're about. */
export async function findClubs(query = "", limit = 50): Promise<ClubSummary[]> {
  const q = query.trim();
  const pattern = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const rows = await db
    .select()
    .from(clubs)
    .where(and(isNull(clubs.closedAt), isNull(clubs.removedAt), q ? or(ilike(clubs.name, pattern), ilike(clubs.handle, pattern), ilike(clubs.about, pattern)) : undefined))
    .orderBy(desc(clubs.memberCount), asc(clubs.id))
    .limit(limit);
  return rows.map(toClubSummary);
}

export async function createClub(ownerId: string, input: { name: string; handle: string; about: string; rules: string }): Promise<string> {
  const parsed = newClubSchema.safeParse(input);
  if (!parsed.success) throw new AppError(firstError(parsed.error));
  try {
    return await db.transaction(async (tx) => {
      // Locking the person makes two attempts at once count each other.
      const [owner] = await tx.select().from(users).where(eq(users.id, ownerId)).for("no key update");
      if (!owner || owner.suspendedAt) throw new AppError("Your account can't start a club right now.", "forbidden");
      if (mustConfirmEmail(owner)) throw new AppError("Confirm your email address before starting a club.", "forbidden");
      const mine = await tx.select({ role: clubMembers.role }).from(clubMembers).where(eq(clubMembers.userId, ownerId));
      if (mine.filter((m) => m.role === "owner").length >= LIMITS.clubsOwned) throw new AppError(`You can run up to ${LIMITS.clubsOwned} clubs.`);
      if (mine.length >= LIMITS.clubsJoined) throw new AppError(`You can be in up to ${LIMITS.clubsJoined} clubs.`);
      const [club] = await tx.insert(clubs).values({ ...parsed.data, memberCount: 1 }).returning();
      await tx.insert(clubMembers).values({ clubId: club.id, userId: ownerId, role: "owner" });
      return club.handle;
    });
  } catch (err) {
    if (isUniqueViolation(err, "clubs_handle_uq")) throw new AppError("There's already a club at that address. Try another.", "conflict");
    throw err;
  }
}

/** Locks the club, so joins, removals and changes of role take turns. */
async function lockClub(tx: Executor, clubId: string): Promise<ClubRow> {
  const [club] = await tx.select().from(clubs).where(eq(clubs.id, clubId)).for("no key update");
  if (!club || club.removedAt) throw new AppError("That club isn't available.", "not_found");
  return club;
}

async function roleIn(clubId: string, userId: string, exec: Executor = db): Promise<ClubRole | null> {
  const [row] = await exec
    .select({ role: clubMembers.role })
    .from(clubMembers)
    .where(and(eq(clubMembers.clubId, clubId), eq(clubMembers.userId, userId)));
  return row?.role ?? null;
}

async function requireStaff(tx: Executor, clubId: string, userId: string): Promise<ClubRole> {
  const role = await roleIn(clubId, userId, tx);
  if (!role || !runsClub(role)) throw new AppError("Only the club's owner and mods can do that.", "forbidden");
  return role;
}

async function requireOwner(tx: Executor, clubId: string, userId: string): Promise<void> {
  if ((await roleIn(clubId, userId, tx)) !== "owner") throw new AppError("Only the club's owner can do that.", "forbidden");
}

export async function updateClub(viewerId: string, clubId: string, input: { name: string; about: string; rules: string }): Promise<void> {
  const parsed = clubSchema.safeParse(input);
  if (!parsed.success) throw new AppError(firstError(parsed.error));
  await db.transaction(async (tx) => {
    await lockClub(tx, clubId);
    await requireStaff(tx, clubId, viewerId);
    await tx.update(clubs).set(parsed.data).where(eq(clubs.id, clubId));
  });
}

/** A closed club stays up to read, but nobody can join or post. The owner can open it again. */
export async function setClubClosed(viewerId: string, clubId: string, closed: boolean): Promise<void> {
  await db.transaction(async (tx) => {
    await lockClub(tx, clubId);
    await requireOwner(tx, clubId, viewerId);
    await tx.update(clubs).set({ closedAt: closed ? new Date() : null }).where(eq(clubs.id, clubId));
  });
}

export async function joinClub(viewerId: string, clubId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const club = await lockClub(tx, clubId);
    if (club.closedAt) throw new AppError("This club is closed, so nobody can join it.");
    const [ban] = await tx.select().from(clubBans).where(and(eq(clubBans.clubId, clubId), eq(clubBans.userId, viewerId)));
    if (ban) throw new AppError("This club's mods removed you, so you can't rejoin.", "forbidden");
    const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(clubMembers).where(eq(clubMembers.userId, viewerId));
    if (n >= LIMITS.clubsJoined) throw new AppError(`You can be in up to ${LIMITS.clubsJoined} clubs.`);
    const added = await tx.insert(clubMembers).values({ clubId, userId: viewerId }).onConflictDoNothing().returning();
    if (added.length) await countMembers(tx, clubId, 1);
  });
}

export async function leaveClub(viewerId: string, clubId: string): Promise<void> {
  await db.transaction(async (tx) => {
    // Not `lockClub`: you can always leave, even a club that's been taken down.
    await tx.select({ id: clubs.id }).from(clubs).where(eq(clubs.id, clubId)).for("no key update");
    if ((await roleIn(clubId, viewerId, tx)) === "owner") throw new AppError("You own this club. Hand it to one of its mods first, then you can leave.");
    await dropMember(tx, clubId, viewerId);
  });
}

const countMembers = (tx: Executor, clubId: string, by: 1 | -1) =>
  tx
    .update(clubs)
    .set({ memberCount: sql`greatest(${clubs.memberCount} + ${by}, 0)` })
    .where(eq(clubs.id, clubId));

async function dropMember(tx: Executor, clubId: string, userId: string): Promise<boolean> {
  const gone = await tx.delete(clubMembers).where(and(eq(clubMembers.clubId, clubId), eq(clubMembers.userId, userId))).returning();
  if (gone.length) {
    await countMembers(tx, clubId, -1);
    await leaveClubEvents(tx, clubId, userId);
  }
  return gone.length > 0;
}

/** Whether a club's posts go in your Home. */
export async function setClubInHome(viewerId: string, clubId: string, inHome: boolean): Promise<void> {
  const changed = await db
    .update(clubMembers)
    .set({ inHome })
    .where(and(eq(clubMembers.clubId, clubId), eq(clubMembers.userId, viewerId)))
    .returning();
  if (!changed.length) throw new AppError("Join the club first.");
}

/** `clubRole` is what they are in the club. `role` is what they are on NoElons. */
export type ClubMember = UserSummary & { clubRole: ClubRole };

const listed = (clubId: string, ...and_: (SQL | undefined)[]) => and(eq(clubMembers.clubId, clubId), isNull(users.suspendedAt), ...and_);

/** Who runs a club. Anyone can see this. */
export async function clubStaff(clubId: string): Promise<ClubMember[]> {
  const rows = await db
    .select({ user: users, role: clubMembers.role })
    .from(clubMembers)
    .innerJoin(users, eq(users.id, clubMembers.userId))
    .where(listed(clubId, inArray(clubMembers.role, ["owner", "mod"])))
    .orderBy(sql`${clubMembers.role} = 'owner' desc`, asc(users.username));
  return rows.map((r) => ({ ...toUserSummary(r.user), clubRole: r.role }));
}

/** Everyone else in a club, by username. Which clubs you're in can say a lot about you, so only other members can see this. */
export async function ordinaryMembers(clubId: string, viewerId: string, after: string | null, limit = 50): Promise<{ items: ClubMember[]; next: string | null }> {
  if (!(await roleIn(clubId, viewerId))) throw new AppError("Only members can see who's in a club.", "forbidden");
  const rows = await db
    .select({ user: users, role: clubMembers.role })
    .from(clubMembers)
    .innerJoin(users, eq(users.id, clubMembers.userId))
    .where(listed(clubId, eq(clubMembers.role, "member"), after ? gt(users.username, after) : undefined))
    .orderBy(asc(users.username))
    .limit(limit + 1);
  const items = rows.slice(0, limit).map((r) => ({ ...toUserSummary(r.user), clubRole: r.role }));
  return { items, next: rows.length > limit ? items[limit - 1].username : null };
}

/** People the mods removed, most recent first. For the owner and mods. */
export async function removedFromClub(viewerId: string, clubId: string): Promise<UserSummary[]> {
  await requireStaff(db, clubId, viewerId);
  const rows = await db
    .select({ user: users })
    .from(clubBans)
    .innerJoin(users, eq(users.id, clubBans.userId))
    .where(eq(clubBans.clubId, clubId))
    .orderBy(desc(clubBans.createdAt))
    .limit(200);
  return rows.map((r) => toPickedSummary(r.user));
}

type ClubAction = Extract<(typeof moderationActions.$inferInsert)["action"], `club_${string}`>;

/** Changes to who runs a club. Only these name anyone in the public log: the rest are about members, and a name there would invite a pile-on. */
const NAMED = new Set<ClubAction>(["club_add_mod", "club_remove_mod", "club_new_owner"]);

async function record(tx: Executor, moderatorId: string, action: ClubAction, clubId: string, entry: { userId?: string; postId?: string; note?: string }) {
  const [subject] = entry.userId && NAMED.has(action) ? await tx.select({ username: users.username }).from(users).where(eq(users.id, entry.userId)) : [];
  await tx.insert(moderationActions).values({
    moderatorId,
    action,
    clubId,
    postId: entry.postId,
    subjectUserId: entry.userId,
    subjectUsername: subject?.username ?? "",
    publicNote: (entry.note ?? "").trim().slice(0, 500),
  });
}

/** Take someone out of a club, and keep them out until they're let back in. Their posts stay unless they're taken out too. */
export async function removeFromClub(viewerId: string, clubId: string, userId: string): Promise<void> {
  await db.transaction(async (tx) => {
    await lockClub(tx, clubId);
    const [mine, theirs] = [await requireStaff(tx, clubId, viewerId), await roleIn(clubId, userId, tx)];
    if (!theirs) throw new AppError("They aren't in this club.", "not_found");
    if (!canRemoveMember(mine, theirs)) throw new AppError("Only the owner can remove a mod, and nobody can remove the owner.", "forbidden");
    await dropMember(tx, clubId, userId);
    await tx.insert(clubBans).values({ clubId, userId }).onConflictDoNothing();
    await record(tx, viewerId, "club_remove_member", clubId, { userId });
  });
}

export async function letBackIn(viewerId: string, clubId: string, userId: string): Promise<void> {
  await db.transaction(async (tx) => {
    await lockClub(tx, clubId);
    await requireStaff(tx, clubId, viewerId);
    const lifted = await tx.delete(clubBans).where(and(eq(clubBans.clubId, clubId), eq(clubBans.userId, userId))).returning();
    if (lifted.length) await record(tx, viewerId, "club_let_back_in", clubId, { userId });
  });
}

export async function setClubMod(viewerId: string, clubId: string, userId: string, on: boolean): Promise<void> {
  await db.transaction(async (tx) => {
    await lockClub(tx, clubId);
    await requireOwner(tx, clubId, viewerId);
    const changed = await tx
      .update(clubMembers)
      .set({ role: on ? "mod" : "member" })
      .where(and(eq(clubMembers.clubId, clubId), eq(clubMembers.userId, userId), eq(clubMembers.role, on ? "member" : "mod")))
      .returning();
    if (changed.length) await record(tx, viewerId, on ? "club_add_mod" : "club_remove_mod", clubId, { userId });
  });
}

/** Give a club to one of its mods. Whoever had it stays on as a mod. */
export async function handOverClub(viewerId: string, clubId: string, userId: string): Promise<void> {
  await db.transaction(async (tx) => {
    await lockClub(tx, clubId);
    await requireOwner(tx, clubId, viewerId);
    if ((await roleIn(clubId, userId, tx)) !== "mod") throw new AppError("Make them a mod first, then you can hand the club to them.");
    const [next] = await tx.select({ suspendedAt: users.suspendedAt }).from(users).where(eq(users.id, userId));
    if (next.suspendedAt) throw new AppError("Their account is suspended, so they can't run a club.");
    await makeOwner(tx, clubId, userId);
    await record(tx, viewerId, "club_new_owner", clubId, { userId });
  });
}

async function makeOwner(tx: Executor, clubId: string, userId: string) {
  // One at a time: a club can't have two owners, even for a moment.
  await tx.update(clubMembers).set({ role: "mod" }).where(and(eq(clubMembers.clubId, clubId), eq(clubMembers.role, "owner")));
  await tx.update(clubMembers).set({ role: "owner" }).where(and(eq(clubMembers.clubId, clubId), eq(clubMembers.userId, userId)));
}

/**
 * Before an account goes: pass on the clubs it owns, to the mod or else the
 * member who has been there longest, and close any with nobody left in them.
 */
export async function leaveAllClubs(tx: Executor, userId: string): Promise<void> {
  // Nobody can join a club as they delete their account: it would go on counting them.
  await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("update");
  const mine = await tx.select().from(clubMembers).where(eq(clubMembers.userId, userId)).orderBy(asc(clubMembers.clubId));
  for (const { clubId, role } of mine) {
    await tx.select({ id: clubs.id }).from(clubs).where(eq(clubs.id, clubId)).for("no key update");
    await dropMember(tx, clubId, userId);
    if (role !== "owner") continue;
    const [next] = await tx
      .select({ id: users.id, username: users.username })
      .from(clubMembers)
      .innerJoin(users, eq(users.id, clubMembers.userId))
      .where(listed(clubId))
      .orderBy(sql`${clubMembers.role} = 'mod' desc`, asc(clubMembers.createdAt), asc(users.id))
      .limit(1);
    if (!next) {
      await tx.update(clubs).set({ closedAt: sql`coalesce(${clubs.closedAt}, now())` }).where(eq(clubs.id, clubId));
      continue;
    }
    await makeOwner(tx, clubId, next.id);
    await tx.insert(moderationActions).values({ action: "club_new_owner", clubId, subjectUserId: next.id, subjectUsername: next.username, publicNote: "The last owner deleted their account." });
  }
}

/** The club someone is about to post in, once we know they may. Null when it was taken down and only the conversation is left. */
export async function clubForPosting(clubId: string, userId: string, doing: "post" | "reply" | "change events"): Promise<string | null> {
  const [club] = await db.select().from(clubs).where(eq(clubs.id, clubId));
  if (club?.removedAt && doing === "reply") return null;
  if (!club || club.removedAt) throw new AppError("That club isn't available.", "not_found");
  if (club.closedAt) throw new AppError(`${club.name} is closed, so nobody can ${doing} in it.`, "forbidden");
  if (!(await roleIn(clubId, userId))) throw new AppError(`Join ${club.name} to ${doing} in it.`, "forbidden");
  return club.id;
}

/** A post its club's mods can act on. Reposts and posts outside clubs have none. */
async function requireClubPost(tx: Executor, viewerId: string, postId: string) {
  const [post] = await tx.select().from(posts).where(eq(posts.id, postId));
  if (!post?.clubId || post.deletedAt) throw new AppError("That post isn't in a club.", "not_found");
  await lockClub(tx, post.clubId);
  await requireStaff(tx, post.clubId, viewerId);
  return { clubId: post.clubId, authorId: post.authorId };
}

/** Take a post out of the club. It stays on its author's profile, where the club has no say. */
export async function takeOutPost(viewerId: string, postId: string, note: string): Promise<void> {
  await db.transaction(async (tx) => {
    const { clubId, authorId } = await requireClubPost(tx, viewerId, postId);
    const done = await tx.update(posts).set({ takenOutAt: new Date() }).where(and(eq(posts.id, postId), isNull(posts.takenOutAt))).returning({ id: posts.id });
    if (done.length) await record(tx, viewerId, "club_take_out_post", clubId, { userId: authorId, postId, note });
  });
}

export async function putBackPost(viewerId: string, postId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const { clubId, authorId } = await requireClubPost(tx, viewerId, postId);
    const done = await tx.update(posts).set({ takenOutAt: null }).where(and(eq(posts.id, postId), isNotNull(posts.takenOutAt))).returning({ id: posts.id });
    if (done.length) await record(tx, viewerId, "club_put_back_post", clubId, { userId: authorId, postId });
  });
}
