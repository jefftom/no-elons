/**
 * "Your data leaves with you." A complete, documented JSON export of
 * everything a member has created. Format version lets importers (including
 * a future ActivityPub migration tool) evolve safely.
 */
import { and, asc, desc, eq, gt, inArray, sql } from "drizzle-orm";
import { db } from "../db";
import { blocks, bookmarks, clubs, eventGuests, events, follows, invites, likes, listMembers, lists, mutes, postMedia, postRevisions, posts, todayLikes, todayPosts, users } from "../db/schema";
import { mediaUrl } from "../storage";
import { clubsOf } from "./clubs";
import { eventRevision } from "./event-rows";
import { getFeedSettings, limitedPeople } from "./feed-settings";
import { invitedBy } from "./signups";

export async function exportUserData(userId: string, origin: string) {
  const [user] = await db.select().from(users).where(eq(users.id, userId));
  if (!user) return null;
  const abs = (key: string | null) => {
    const url = mediaUrl(key);
    return url ? new URL(url, origin).toString() : null;
  };

  const myPosts = await db.select().from(posts).where(eq(posts.authorId, userId)).orderBy(asc(posts.id));
  const live = myPosts.filter((p) => !p.deletedAt);
  const postIds = live.map((p) => p.id);
  const [media, revisions, myLikes, myBookmarks, following, followers, myBlocks, myMutes, myLists] = await Promise.all([
    postIds.length ? db.select().from(postMedia).where(inArray(postMedia.postId, postIds)).orderBy(asc(postMedia.position)) : [],
    postIds.length ? db.select().from(postRevisions).where(inArray(postRevisions.postId, postIds)).orderBy(asc(postRevisions.id)) : [],
    db.select({ postId: likes.postId, at: likes.createdAt }).from(likes).where(eq(likes.userId, userId)).orderBy(desc(likes.id)),
    db.select({ postId: bookmarks.postId, at: bookmarks.createdAt }).from(bookmarks).where(eq(bookmarks.userId, userId)).orderBy(desc(bookmarks.id)),
    db.select({ username: users.username, at: follows.createdAt }).from(follows).innerJoin(users, eq(users.id, follows.followeeId)).where(eq(follows.followerId, userId)),
    db.select({ username: users.username, at: follows.createdAt }).from(follows).innerJoin(users, eq(users.id, follows.followerId)).where(eq(follows.followeeId, userId)),
    db.select({ username: users.username }).from(blocks).innerJoin(users, eq(users.id, blocks.blockedId)).where(eq(blocks.blockerId, userId)),
    db.select({ username: users.username }).from(mutes).innerJoin(users, eq(users.id, mutes.mutedId)).where(eq(mutes.muterId, userId)),
    db.select().from(lists).where(eq(lists.ownerId, userId)),
  ]);
  const clubIds = [...new Set(live.map((p) => p.clubId).filter((x): x is string => !!x))];
  const clubPosts = live.filter((p) => p.clubId).map((p) => p.id);
  const [homeFeed, seenLess, inviter, myInvites, myClubs, postedIn, myEvents, goingTo, myToday, likedToday] = await Promise.all([
    getFeedSettings(userId),
    limitedPeople(userId),
    invitedBy(userId),
    db.select().from(invites).where(eq(invites.inviterId, userId)).orderBy(asc(invites.id)),
    clubsOf(userId),
    clubIds.length ? db.select({ id: clubs.id, handle: clubs.handle }).from(clubs).where(inArray(clubs.id, clubIds)) : [],
    clubPosts.length ? db.select().from(events).where(inArray(events.postId, clubPosts)) : [],
    db.select({ event: events, at: eventGuests.createdAt }).from(eventGuests).innerJoin(events, eq(events.postId, eventGuests.postId)).where(eq(eventGuests.userId, userId)).orderBy(asc(events.startsAt)),
    db.select().from(todayPosts).where(and(eq(todayPosts.authorId, userId), gt(todayPosts.expiresAt, sql`now()`))).orderBy(asc(todayPosts.id)),
    db.select({ id: todayLikes.todayId, at: todayLikes.createdAt }).from(todayLikes).where(eq(todayLikes.userId, userId)).orderBy(desc(todayLikes.todayId)),
  ]);
  const eventOf = new Map(myEvents.map((e) => [e.postId, { ...eventRevision(e), cancelledAt: e.cancelledAt?.toISOString() ?? null }]));
  const clubHandle = new Map(postedIn.map((c) => [c.id, c.handle]));
  const listIds = myLists.map((l) => l.id);
  const members = listIds.length
    ? await db.select({ listId: listMembers.listId, username: users.username }).from(listMembers).innerJoin(users, eq(users.id, listMembers.userId)).where(inArray(listMembers.listId, listIds))
    : [];

  return {
    format: "noelons-export",
    version: 1,
    exportedAt: new Date().toISOString(),
    profile: {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      email: user.email,
      emailConfirmedAt: user.emailVerifiedAt?.toISOString() ?? null,
      bio: user.bio,
      location: user.location,
      website: user.website,
      avatar: abs(user.avatarKey),
      banner: abs(user.bannerKey),
      createdAt: user.createdAt.toISOString(),
      invitedBy: inviter,
    },
    posts: live.map((p) => ({
      id: p.id,
      url: new URL(`/p/${p.id}`, origin).toString(),
      type: p.repostOfId ? "repost" : p.replyToId ? "reply" : p.quoteOfId ? "quote" : "post",
      body: p.body,
      contentWarning: p.contentWarning,
      replyTo: p.replyToId,
      quoteOf: p.quoteOfId,
      repostOf: p.repostOfId,
      club: p.clubId ? { handle: clubHandle.get(p.clubId) ?? null, takenOutAt: p.takenOutAt?.toISOString() ?? null } : null,
      event: eventOf.get(p.id) ?? null,
      createdAt: p.createdAt.toISOString(),
      editedAt: p.editedAt?.toISOString() ?? null,
      removedByModerators: p.removedAt ? { at: p.removedAt.toISOString(), rule: p.removalRule } : null,
      media: media.filter((m) => m.postId === p.id).map((m) => ({ url: abs(m.storageKey), alt: m.altText, width: m.width, height: m.height, ...(m.videoKey ? { video: abs(m.videoKey), seconds: (m.videoMs ?? 0) / 1000, captions: m.captions } : {}) })),
      previousVersions: revisions.filter((r) => r.postId === p.id).map((r) => ({ body: r.body, contentWarning: r.contentWarning, event: r.event, publishedAt: r.publishedAt.toISOString() })),
    })),
    // Only what's still up. We don't keep the rest either.
    today: myToday.map((t) => ({
      id: t.id,
      body: t.body,
      contentWarning: t.contentWarning,
      photo: t.photoKey ? { url: abs(t.photoKey), alt: t.altText, width: t.photoWidth, height: t.photoHeight } : null,
      createdAt: t.createdAt.toISOString(),
      goneAt: t.expiresAt.toISOString(),
      removedByModerators: t.removedAt ? { at: t.removedAt.toISOString(), rule: t.removalRule } : null,
    })),
    likedInToday: likedToday.map((l) => ({ id: l.id, at: l.at.toISOString() })),
    likes: myLikes.map((l) => ({ postId: l.postId, at: l.at.toISOString() })),
    bookmarks: myBookmarks.map((b) => ({ postId: b.postId, at: b.at.toISOString() })),
    following: following.map((f) => ({ username: f.username, since: f.at.toISOString() })),
    followers: followers.map((f) => ({ username: f.username, since: f.at.toISOString() })),
    blocks: myBlocks.map((b) => b.username),
    mutes: myMutes.map((m) => m.username),
    homeFeed: { ...homeFeed, people: seenLess.map((p) => ({ username: p.username, amount: p.amount })) },
    clubs: myClubs.map((c) => ({ handle: c.handle, name: c.name, role: c.role, inHome: c.inHome })),
    // Not who else is going: that's theirs.
    goingTo: goingTo.map((g) => ({ postId: g.event.postId, title: g.event.title, startsAt: g.event.startsAt.toISOString(), since: g.at.toISOString() })),
    invites: myInvites.map((i) => ({ createdAt: i.createdAt.toISOString(), peopleJoined: i.uses })),
    lists: myLists.map((l) => ({
      name: l.name,
      description: l.description,
      private: l.isPrivate,
      members: members.filter((m) => m.listId === l.id).map((m) => m.username),
    })),
  };
}
