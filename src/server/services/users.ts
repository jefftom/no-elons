/** Accounts and profiles. */
import { and, eq, ne, or, sql } from "drizzle-orm";
import { firstError, passwordChangeSchema, profileSchema, signupSchema } from "@/lib/validation";
import { db, type Executor } from "../db";
import { emailTokens, postMedia, posts, sessions, todayPosts, users } from "../db/schema";
import { dummyPasswordHash, hashPassword, verifyPassword } from "../auth/password";
import { discard, eraseLater, eraseNow } from "../erasure";
import { AppError, isUniqueViolation } from "../errors";
import { storeAvatar, storeBanner } from "../media";
import { toProfileView, type ProfileView } from "../views";
import { leaveAllClubs } from "./clubs";
import { dropGuests } from "./event-rows";
import { unpostedFiles } from "./video-rows";

export type UserRow = typeof users.$inferSelect;

export async function createUser(
  input: { username: string; displayName: string; email: string; password: string },
  options: {
    createdAt?: Date;
    emailVerified?: boolean;
    /** Decides whether they may join: throws if not, and returns the invite they used, if any. Without it anyone gets in, so pages use `signUp`. */
    admit?: (tx: Executor) => Promise<string | null>;
  } = {},
): Promise<UserRow> {
  const parsed = signupSchema.safeParse(input);
  if (!parsed.success) throw new AppError(firstError(parsed.error));
  const { username, displayName, email, password } = parsed.data;
  const passwordHash = await hashPassword(password);
  try {
    return await db.transaction(async (tx) => {
      const inviteId = (await options.admit?.(tx)) ?? null;
      const [user] = await tx
        .insert(users)
        .values({ username, displayName, email, passwordHash, inviteId, createdAt: options.createdAt ?? new Date(), emailVerifiedAt: options.emailVerified ? new Date() : null })
        .returning();
      return user;
    });
  } catch (err) {
    if (isUniqueViolation(err, "users_username_uq")) throw new AppError("That username is taken.", "conflict");
    if (isUniqueViolation(err, "users_email_uq")) throw new AppError("There's already an account with that email.", "conflict");
    throw err;
  }
}

/** Finds an account by username or email. */
export async function findByIdentifier(identifier: string): Promise<UserRow | null> {
  const id = identifier.trim().toLowerCase().replace(/^@/, "");
  const [user] = await db
    .select()
    .from(users)
    .where(or(eq(users.username, id), eq(users.email, id)))
    .limit(1);
  return user ?? null;
}

/** Username-or-email + password. Constant-ish time whether or not the account exists. */
export async function authenticate(identifier: string, password: string): Promise<UserRow | null> {
  const user = await findByIdentifier(identifier);
  if (!user) {
    await verifyPassword(await dummyPasswordHash(), password);
    return null;
  }
  const ok = await verifyPassword(user.passwordHash, password);
  if (!ok) return null;
  if (user.suspendedAt) throw new AppError("This account is suspended. See the transparency log for details.", "forbidden");
  return user;
}

export async function getUserById(id: string): Promise<UserRow | null> {
  const [user] = await db.select().from(users).where(eq(users.id, id));
  return user ?? null;
}

/**
 * A suspended account comes back without anything its owner wrote or uploaded,
 * since that may be what broke the rules. Moderators need to see it, so they
 * ask for it with `showSuspended`.
 */
export async function getProfile(username: string, { showSuspended = false } = {}): Promise<ProfileView | null> {
  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.username, username.toLowerCase()))
    .limit(1);
  if (!user) return null;
  const profile = toProfileView(user);
  if (!profile.suspended || showSuspended) return profile;
  return { ...profile, displayName: profile.username, avatarUrl: null, bannerUrl: null, bio: "", location: "", website: "" };
}

export async function updateProfile(
  userId: string,
  input: { displayName: string; bio: string; location: string; website: string },
  files: { avatar?: Buffer | null; banner?: Buffer | null; removeAvatar?: boolean; removeBanner?: boolean } = {},
): Promise<void> {
  const parsed = profileSchema.safeParse(input);
  if (!parsed.success) throw new AppError(firstError(parsed.error));

  const patch: Partial<typeof users.$inferInsert> = { ...parsed.data };
  const old: Array<string | null> = [];
  try {
    if (files.avatar) patch.avatarKey = await storeAvatar(files.avatar);
    else if (files.removeAvatar) patch.avatarKey = null;
    if (files.banner) patch.bannerKey = await storeBanner(files.banner);
    else if (files.removeBanner) patch.bannerKey = null;

    await db.transaction(async (tx) => {
      // Read again under a lock: two saves at once would otherwise both replace the same picture, and one would never be erased.
      const [was] = await tx.select({ avatarKey: users.avatarKey, bannerKey: users.bannerKey }).from(users).where(eq(users.id, userId)).for("no key update");
      if (!was) throw new AppError("Account not found.", "not_found");
      if (patch.avatarKey !== undefined) old.push(was.avatarKey);
      if (patch.bannerKey !== undefined) old.push(was.bannerKey);
      await tx.update(users).set(patch).where(eq(users.id, userId));
      await eraseLater(tx, old);
    });
  } catch (err) {
    await discard([patch.avatarKey, patch.bannerKey]);
    throw err;
  }
  await eraseNow(old);
}

export async function setHideCounts(userId: string, hideCounts: boolean): Promise<void> {
  await db.update(users).set({ hideCounts }).where(eq(users.id, userId));
}

/** A new password ends every session, and cancels reset links and address changes that whoever knew the old one may have asked for. */
export async function setPassword(tx: Executor, userId: string, passwordHash: string): Promise<void> {
  const [user] = await tx.update(users).set({ passwordHash }).where(eq(users.id, userId)).returning();
  await tx.delete(sessions).where(eq(sessions.userId, userId));
  if (user) await tx.delete(emailTokens).where(and(eq(emailTokens.userId, userId), or(eq(emailTokens.purpose, "password_reset"), ne(emailTokens.email, user.email))));
}

export async function changePassword(userId: string, input: { current: string; next: string }): Promise<void> {
  const parsed = passwordChangeSchema.safeParse(input);
  if (!parsed.success) throw new AppError(firstError(parsed.error));
  const user = await getUserById(userId);
  if (!user || !(await verifyPassword(user.passwordHash, parsed.data.current))) {
    throw new AppError("Your current password isn't right.", "forbidden");
  }
  const passwordHash = await hashPassword(parsed.data.next);
  await db.transaction((tx) => setPassword(tx, userId, passwordHash));
}

/**
 * Permanently delete an account and everything it owns. Posts cascade away
 * (replies from others keep a "deleted" placeholder via ON DELETE SET NULL).
 */
export async function deleteAccount(userId: string, confirmUsername: string, password: string): Promise<void> {
  const user = await getUserById(userId);
  if (!user) return;
  if (confirmUsername.trim().toLowerCase() !== user.username) throw new AppError("Type your username exactly to confirm.");
  if (!(await verifyPassword(user.passwordHash, password))) throw new AppError("That password isn't right.", "forbidden");

  const files: Array<string | null> = [];
  await db.transaction(async (tx) => {
    // Locked first, so nothing can be posted between listing the files and the rows going.
    const [account] = await tx.select({ avatarKey: users.avatarKey, bannerKey: users.bannerKey }).from(users).where(eq(users.id, userId)).for("update");
    if (!account) return;
    const media = await tx
      .select({ full: postMedia.storageKey, thumb: postMedia.thumbKey, video: postMedia.videoKey })
      .from(postMedia)
      .innerJoin(posts, eq(posts.id, postMedia.postId))
      .where(eq(posts.authorId, userId));
    const today = await tx.select({ key: todayPosts.photoKey }).from(todayPosts).where(eq(todayPosts.authorId, userId));
    files.push(account.avatarKey, account.bannerKey, ...media.flatMap((m) => [m.full, m.thumb, m.video]), ...today.map((t) => t.key), ...(await unpostedFiles(tx, userId)));
    await eraseLater(tx, files);

    // Keep other people's counters honest before the cascade wipes the edges.
    await tx.execute(sql`
      update users set follower_count = greatest(follower_count - 1, 0)
      where id in (select followee_id from follows where follower_id = ${userId})
    `);
    await tx.execute(sql`
      update users set following_count = greatest(following_count - 1, 0)
      where id in (select follower_id from follows where followee_id = ${userId})
    `);
    await tx.execute(sql`
      update posts p set like_count = greatest(p.like_count - 1, 0)
      from likes l where l.post_id = p.id and l.user_id = ${userId}
    `);
    await tx.execute(sql`
      update posts p set repost_count = greatest(p.repost_count - 1, 0)
      from posts r where r.repost_of_id = p.id and r.author_id = ${userId}
    `);
    await tx.execute(sql`
      update posts p set reply_count = greatest(p.reply_count - sub.n, 0)
      from (
        select reply_to_id, count(*)::int as n from posts
        where author_id = ${userId} and reply_to_id is not null and deleted_at is null
        group by reply_to_id
      ) sub
      where p.id = sub.reply_to_id and p.author_id <> ${userId}
    `);
    await tx.execute(sql`
      update posts p set quote_count = greatest(p.quote_count - sub.n, 0)
      from (
        select quote_of_id, count(*)::int as n from posts
        where author_id = ${userId} and quote_of_id is not null and deleted_at is null
        group by quote_of_id
      ) sub
      where p.id = sub.quote_of_id and p.author_id <> ${userId}
    `);
    await tx.execute(sql`
      update lists set member_count = greatest(member_count - 1, 0)
      where id in (select list_id from list_members where user_id = ${userId})
    `);
    await leaveAllClubs(tx, userId);
    await dropGuests(tx, sql`g.user_id = ${userId}`);
    await tx.delete(users).where(eq(users.id, userId));
  });
  await eraseNow(files);
}
