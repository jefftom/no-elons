/**
 * Who can join: anyone, people with an invite, or nobody. Admins choose, and
 * every change is in the public log.
 *
 * A member's invite works for one person. Admins can make one for a group.
 */
import { and, desc, eq, inArray, isNull, lt, notInArray, sql, sum } from "drizzle-orm";
import { LIMITS } from "@/lib/limits";
import { SIGNUP_MODES, type SignupMode } from "@/lib/signups";
import { generateToken } from "../auth/token";
import { db, type Executor } from "../db";
import { follows, invites, moderationActions, siteSettings, users } from "../db/schema";
import { AppError } from "../errors";
import { toUserSummary, type UserSummary } from "../views";
import { mustConfirmEmail } from "./email-address";
import { follow, hiddenAuthorIds } from "./relationships";
import { createUser, type UserRow } from "./users";

export async function getSignupMode(exec: Executor = db): Promise<SignupMode> {
  const [row] = await exec.select({ mode: siteSettings.signupMode }).from(siteSettings);
  return row?.mode ?? "open";
}

export async function setSignupMode(adminId: string, mode: string): Promise<void> {
  const chosen = SIGNUP_MODES.find((m) => m.mode === mode);
  if (!chosen) throw new AppError("Choose who can join.");
  await db.transaction(async (tx) => {
    const [admin] = await tx.select().from(users).where(eq(users.id, adminId));
    if (admin?.role !== "admin" || admin.suspendedAt) throw new AppError("Only admins can change who can join.", "forbidden");
    await tx.insert(siteSettings).values({}).onConflictDoNothing();
    const [current] = await tx.select().from(siteSettings).for("update");
    if (current.signupMode === chosen.mode) return;
    await tx.update(siteSettings).set({ signupMode: chosen.mode });
    await tx.insert(moderationActions).values({ moderatorId: adminId, action: "change_signups", subjectUsername: "", publicNote: chosen.announcement });
  });
}

/** Has room left, and whoever made it is still in good standing. */
const usable = (exec: Executor) =>
  and(lt(invites.uses, invites.maxUses), inArray(invites.inviterId, exec.select({ id: users.id }).from(users).where(isNull(users.suspendedAt))));

/** Who an invite is from, or null if it doesn't work (any more). */
export async function inviteFrom(code: string): Promise<UserSummary | null> {
  const [row] = await db
    .select({ inviter: users })
    .from(invites)
    .innerJoin(users, eq(users.id, invites.inviterId))
    .where(and(eq(invites.code, code), usable(db)));
  return row ? toUserSummary(row.inviter) : null;
}

/** Creates an account if the site is letting this person in. They start out following whoever invited them. */
export async function signUp(input: Parameters<typeof createUser>[0], code: string | null): Promise<UserRow> {
  let inviterId: string | null = null;
  const user = await createUser(input, {
    // Runs with the insert, so a sign-up that fails (a taken username, say) doesn't use up the invite.
    admit: async (tx) => {
      const mode = await getSignupMode(tx);
      if (mode === "closed") throw new AppError("NoElons isn't taking new members right now.", "forbidden");
      // One statement, so two people racing for the last place can't both get it.
      const [invite] = code
        ? await tx.update(invites).set({ uses: sql`${invites.uses} + 1` }).where(and(eq(invites.code, code), usable(tx))).returning()
        : [];
      if (!invite && mode === "invite") {
        throw new AppError(code ? "That invite has already been used or was cancelled. Ask for a new one." : "You need an invite to join right now.", "forbidden");
      }
      inviterId = invite?.inviterId ?? null;
      return invite?.id ?? null;
    },
  });
  // The account exists by now. Not following someone is no reason to say it failed.
  if (inviterId) await follow(user.id, inviterId).catch((err) => console.error("[invite] couldn't follow the inviter:", (err as Error).message));
  return user;
}

/** How many more people this member can invite. Admins have no limit. */
async function invitesLeft(user: UserRow, exec: Executor = db): Promise<number | null> {
  if (user.role === "admin") return null;
  const [row] = await exec.select({ n: sum(invites.maxUses).mapWith(Number) }).from(invites).where(eq(invites.inviterId, user.id));
  return Math.max(0, LIMITS.invitesPerMember - (row.n ?? 0));
}

export async function createInvite(userId: string, people = 1): Promise<void> {
  if (!Number.isInteger(people) || people < 1 || people > LIMITS.peoplePerInvite) {
    throw new AppError(`An invite can be for 1 to ${LIMITS.peoplePerInvite} people.`);
  }
  await db.transaction(async (tx) => {
    // Locked, so asking twice at once can't go over the limit.
    const [user] = await tx.select().from(users).where(eq(users.id, userId)).for("no key update");
    if (!user || user.suspendedAt) throw new AppError("Account not found.", "not_found");
    if (mustConfirmEmail(user)) throw new AppError("Confirm your email address before inviting people.", "forbidden");
    if (people > 1 && user.role !== "admin") throw new AppError("Your invites are for one person each.", "forbidden");
    if ((await invitesLeft(user, tx)) === 0) throw new AppError("You've used all your invites.", "forbidden");
    await tx.insert(invites).values({ inviterId: userId, maxUses: people, code: generateToken().slice(0, 12) }); // 60 random bits
  });
}

/** Stops an invite working. Places nobody took go back to the member. */
export async function cancelInvite(userId: string, inviteId: string): Promise<void> {
  await db.update(invites).set({ maxUses: sql`${invites.uses}` }).where(and(eq(invites.id, inviteId), eq(invites.inviterId, userId)));
}

export async function listInvites(user: UserRow, limit = 100) {
  const hidden = [...(await hiddenAuthorIds(user.id))];
  const [open, joined, left] = await Promise.all([
    db.select().from(invites).where(and(eq(invites.inviterId, user.id), lt(invites.uses, invites.maxUses))).orderBy(desc(invites.id)),
    db
      .select({ user: users, followId: follows.id })
      .from(users)
      .innerJoin(invites, eq(invites.id, users.inviteId))
      .leftJoin(follows, and(eq(follows.followerId, user.id), eq(follows.followeeId, users.id)))
      .where(and(eq(invites.inviterId, user.id), isNull(users.suspendedAt), hidden.length ? notInArray(users.id, hidden) : undefined))
      .orderBy(desc(users.id))
      .limit(limit),
    invitesLeft(user),
  ]);
  return {
    open: open.map(({ id, code, uses, maxUses }) => ({ id, code, uses, maxUses })),
    joined: joined.map((r) => ({ ...toUserSummary(r.user), bio: r.user.bio, following: !!r.followId })),
    left,
  };
}

/** For moderators, and for the member's own export. */
export async function invitedBy(userId: string): Promise<string | null> {
  const [row] = await db
    .select({ inviterId: invites.inviterId })
    .from(users)
    .innerJoin(invites, eq(invites.id, users.inviteId))
    .where(eq(users.id, userId));
  if (!row) return null;
  const [inviter] = await db.select({ username: users.username }).from(users).where(eq(users.id, row.inviterId));
  return inviter?.username ?? null;
}
