/**
 * NoElons data model.
 *
 * Conventions
 * - Every row id is a UUIDv7 generated in the app. v7 ids sort by creation
 *   time, so "id < cursor ORDER BY id DESC" is our universal keyset
 *   pagination and timelines never need OFFSET.
 * - Hot counters (likes, followers, ...) are denormalised onto the parent row
 *   and updated in the same transaction as the write that changes them.
 * - Usernames and emails are stored lower-cased; the app enforces it and a
 *   CHECK constraint backs it up.
 * - Posts are soft-deleted (tombstoned) so threads keep their shape and the
 *   moderation log can point at what was removed. Body + media are scrubbed
 *   on delete.
 */
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  type ExtraConfigColumn,
  boolean,
  check,
  customType,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { Caption } from "../../lib/captions";
import type { ClubRole } from "../../lib/clubs";
import type { Amount } from "../../lib/feed-settings";
import { uuidv7 } from "../../lib/ids";
import type { Paper } from "../../lib/today";

const tsvector = customType<{ data: string }>({
  dataType() {
    return "tsvector";
  },
});

/** Newest first, exactly as `ORDER BY id DESC` sorts. Drizzle's plain `.desc()` adds NULLS LAST, an order no query asks for. */
const newest = (column: ExtraConfigColumn) => column.desc().nullsFirst();
const id = () => uuid("id").primaryKey().$defaultFn(() => uuidv7());
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const userRole = pgEnum("user_role", ["user", "moderator", "admin"]);

export const users = pgTable(
  "users",
  {
    id: id(),
    username: text("username").notNull(),
    email: text("email").notNull(),
    /** When they proved the address is theirs. Until then they can't post (see `mustConfirmEmail`). */
    emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
    passwordHash: text("password_hash").notNull(),
    displayName: text("display_name").notNull(),
    bio: text("bio").notNull().default(""),
    location: text("location").notNull().default(""),
    website: text("website").notNull().default(""),
    avatarKey: text("avatar_key"),
    bannerKey: text("banner_key"),
    pinnedPostId: uuid("pinned_post_id"),
    role: userRole("role").notNull().default("user"),
    /** The invite they joined with, if any. */
    inviteId: uuid("invite_id").references((): AnyPgColumn => invites.id, { onDelete: "set null" }),
    /** "No-ratio mode": hide like/repost counts everywhere for this viewer. */
    hideCounts: boolean("hide_counts").notNull().default(false),
    suspendedAt: timestamp("suspended_at", { withTimezone: true }),
    followerCount: integer("follower_count").notNull().default(0),
    followingCount: integer("following_count").notNull().default(0),
    postCount: integer("post_count").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("users_username_uq").on(t.username),
    uniqueIndex("users_email_uq").on(t.email),
    index("users_invite_idx").on(t.inviteId).where(sql`invite_id is not null`),
    // The /media route checks whose picture or banner a blob is before serving it.
    index("users_avatar_key_idx").on(t.avatarKey).where(sql`avatar_key is not null`),
    index("users_banner_key_idx").on(t.bannerKey).where(sql`banner_key is not null`),
    index("users_username_trgm_idx").using("gin", t.username.op("gin_trgm_ops")),
    index("users_display_name_trgm_idx").using("gin", t.displayName.op("gin_trgm_ops")),
    check("users_username_lower", sql`username = lower(username)`),
    check("users_email_lower", sql`email = lower(email)`),
  ],
);

export const signupMode = pgEnum("signup_mode", ["open", "invite", "closed"]);

/** One row: what admins can change while the site is running. */
export const siteSettings = pgTable(
  "site_settings",
  {
    id: boolean("id").primaryKey().default(true),
    signupMode: signupMode("signup_mode").notNull().default("open"),
  },
  () => [check("site_settings_one_row", sql`id`)],
);

export const invites = pgTable(
  "invites",
  {
    id: id(),
    /** Kept readable, unlike other links: the member who made it can copy it again, and all it does is let someone join. */
    code: text("code").notNull(),
    inviterId: uuid("inviter_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Cancelling lowers this to `uses`. */
    maxUses: integer("max_uses").notNull().default(1),
    uses: integer("uses").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("invites_code_uq").on(t.code), index("invites_inviter_idx").on(t.inviterId), check("invites_uses", sql`uses between 0 and max_uses`)],
);

export const sessions = pgTable(
  "sessions",
  {
    /** sha256(token) — the raw token only ever lives in the user's cookie. */
    id: text("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    userAgent: text("user_agent").notNull().default(""),
    createdAt: createdAt(),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

export const emailTokenPurpose = pgEnum("email_token_purpose", ["password_reset", "confirm_email"]);

/** Links we've emailed that prove someone can read that inbox. */
export const emailTokens = pgTable(
  "email_tokens",
  {
    /** sha256(token) — the link itself only ever exists in the email. */
    id: text("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    purpose: emailTokenPurpose("purpose").notNull(),
    /** Where we sent it. A reset link stops working if the account's address changes. A confirmation makes this the address. */
    email: text("email").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("email_tokens_user_idx").on(t.userId), index("email_tokens_expires_idx").on(t.expiresAt)],
);

/**
 * What a linked page looked like when we fetched it. Rows are never updated: a
 * later fetch of the same address is a new row, so the card on a post can't
 * change after it's posted. Rows no post uses are swept (services/links.ts).
 */
export const linkPreviews = pgTable(
  "link_previews",
  {
    id: id(),
    /** The address in the post, normalised. */
    url: text("url").notNull(),
    /** Where it led after redirects. This is what the card opens and names. */
    finalUrl: text("final_url").notNull(),
    /** Null means we looked and there was nothing to show, which is worth remembering for a while too. */
    title: text("title"),
    description: text("description").notNull().default(""),
    /** Our own copy, so reading a post never contacts the linked site. */
    imageKey: text("image_key"),
    imageWidth: integer("image_width"),
    imageHeight: integer("image_height"),
    imageColor: text("image_color"),
    createdAt: createdAt(),
  },
  (t) => [index("link_previews_url_idx").on(t.url, newest(t.id)), index("link_previews_image_key_idx").on(t.imageKey)],
);

/**
 * Clubs: a page, members, and a timeline of their own. Anyone can read one;
 * only members post in it. The handle is its address, and it never changes.
 */
export const clubs = pgTable(
  "clubs",
  {
    id: id(),
    handle: text("handle").notNull(),
    name: text("name").notNull(),
    about: text("about").notNull().default(""),
    /** The club's own rules, on top of everyone's. */
    rules: text("rules").notNull().default(""),
    memberCount: integer("member_count").notNull().default(0),
    /** Closed by its owner: still there to read, but nobody can join or post. */
    closedAt: timestamp("closed_at", { withTimezone: true }),
    /** Taken down by NoElons' moderators, for breaking `removalRule`. */
    removedAt: timestamp("removed_at", { withTimezone: true }),
    removalRule: text("removal_rule"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("clubs_handle_uq").on(t.handle),
    index("clubs_size_idx").on(t.memberCount.desc().nullsFirst(), t.id),
    check("clubs_handle_lower", sql`handle = lower(handle)`),
  ],
);

export const clubMembers = pgTable(
  "club_members",
  {
    clubId: uuid("club_id")
      .notNull()
      .references(() => clubs.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role").$type<ClubRole>().notNull().default("member"),
    /** Whether they want its posts in Home. Private to them. */
    inHome: boolean("in_home").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.clubId, t.userId] }),
    index("club_members_user_idx").on(t.userId),
    uniqueIndex("club_members_one_owner_uq").on(t.clubId).where(sql`role = 'owner'`),
    check("club_members_role", sql`role in ('owner', 'mod', 'member')`),
  ],
);

/** People a club's mods removed. They can't rejoin until they're let back in. */
export const clubBans = pgTable(
  "club_bans",
  {
    clubId: uuid("club_id")
      .notNull()
      .references(() => clubs.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.clubId, t.userId] }), index("club_bans_user_idx").on(t.userId)],
);

export const posts = pgTable(
  "posts",
  {
    id: id(),
    authorId: uuid("author_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    body: text("body").notNull().default(""),
    contentWarning: text("content_warning"),
    replyToId: uuid("reply_to_id").references((): AnyPgColumn => posts.id, { onDelete: "set null" }),
    /** Denormalised so the home timeline can apply the "replies only from people you follow" rule without a join. */
    replyToAuthorId: uuid("reply_to_author_id").references(() => users.id, { onDelete: "set null" }),
    threadRootId: uuid("thread_root_id"),
    quoteOfId: uuid("quote_of_id").references((): AnyPgColumn => posts.id, { onDelete: "set null" }),
    /** A repost is a post row with no body that points at the original (old-Twitter style). */
    repostOfId: uuid("repost_of_id").references((): AnyPgColumn => posts.id, { onDelete: "cascade" }),
    /** The club it was posted in. A reply is in the same club as the post it answers. */
    clubId: uuid("club_id").references(() => clubs.id),
    /** The club's mods took it out of the club. It's still its author's post, on their profile. */
    takenOutAt: timestamp("taken_out_at", { withTimezone: true }),
    mediaCount: smallint("media_count").notNull().default(0),
    /** Its one attachment is a video. */
    hasVideo: boolean("has_video").notNull().default(false),
    linkPreviewId: uuid("link_preview_id").references(() => linkPreviews.id, { onDelete: "set null" }),
    likeCount: integer("like_count").notNull().default(0),
    repostCount: integer("repost_count").notNull().default(0),
    replyCount: integer("reply_count").notNull().default(0),
    quoteCount: integer("quote_count").notNull().default(0),
    createdAt: createdAt(),
    editedAt: timestamp("edited_at", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    removalRule: text("removal_rule"),
    search: tsvector("search").generatedAlwaysAs(sql`to_tsvector('simple', coalesce(body, '') || ' ' || coalesce(content_warning, ''))`),
  },
  (t) => [
    index("posts_author_idx").on(t.authorId, newest(t.id)),
    index("posts_reply_to_idx").on(t.replyToId, t.id),
    index("posts_quote_of_idx").on(t.quoteOfId),
    index("posts_link_preview_idx").on(t.linkPreviewId).where(sql`link_preview_id is not null`),
    index("posts_live_idx")
      .on(newest(t.id))
      .where(sql`deleted_at is null and removed_at is null`),
    index("posts_photos_idx")
      .on(newest(t.id))
      .where(sql`media_count > 0 and repost_of_id is null and deleted_at is null and removed_at is null`),
    index("posts_videos_idx")
      .on(newest(t.id))
      .where(sql`has_video and repost_of_id is null and deleted_at is null and removed_at is null`),
    index("posts_club_idx")
      .on(t.clubId, newest(t.id))
      .where(sql`club_id is not null and reply_to_id is null and taken_out_at is null`),
    uniqueIndex("posts_one_repost_per_user_uq")
      .on(t.authorId, t.repostOfId)
      .where(sql`repost_of_id is not null`),
    index("posts_search_idx").using("gin", t.search),
  ],
);

/**
 * The time and place of a club post that's an event. The post is what it's
 * about, so replies, reports, blocks and deleting all work as they do for any
 * other post.
 */
export const events = pgTable(
  "events",
  {
    postId: uuid("post_id")
      .primaryKey()
      .references(() => posts.id, { onDelete: "cascade" }),
    clubId: uuid("club_id")
      .notNull()
      .references(() => clubs.id),
    title: text("title").notNull(),
    place: text("place").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    /** When it stops being "coming up": its end, or a few hours after the start if it has none (`overAt` in lib/events.ts). */
    overAt: timestamp("over_at", { withTimezone: true }).notNull(),
    /** Where its clock is, as an IANA name. Times are shown in this zone, whoever is looking. */
    timeZone: text("time_zone").notNull(),
    goingCount: integer("going_count").notNull().default(0),
    /** How many times it has changed. Calendar apps need it to replace the copy they have. */
    revision: integer("revision").notNull().default(0),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  },
  (t) => [index("events_club_idx").on(t.clubId, t.overAt)],
);

/** Who said they're going. Only the club's members can see this. */
export const eventGuests = pgTable(
  "event_guests",
  {
    postId: uuid("post_id")
      .notNull()
      .references(() => events.postId, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.postId, t.userId] }), index("event_guests_user_idx").on(t.userId)],
);

/**
 * "Today": a photo or a few words that everyone stops seeing after 24 hours.
 * These aren't posts on purpose. Nothing that reads `posts` (feeds, search,
 * hashtags, RSS) can show one, so nothing has to remember to leave them out.
 * Rows and photos are erased once they've expired (services/today.ts).
 */
export const todayPosts = pgTable(
  "today_posts",
  {
    id: id(),
    authorId: uuid("author_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    body: text("body").notNull().default(""),
    contentWarning: text("content_warning"),
    /** What the words are on when there's no photo. */
    paper: text("paper").$type<Paper>().notNull(),
    photoKey: text("photo_key"),
    photoWidth: integer("photo_width"),
    photoHeight: integer("photo_height"),
    photoColor: text("photo_color"),
    altText: text("alt_text").notNull().default(""),
    /** From this moment nobody sees it. Its author deleting it brings this forward. */
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    removalRule: text("removal_rule"),
    createdAt: createdAt(),
  },
  (t) => [
    index("today_posts_author_idx").on(t.authorId, newest(t.id)),
    index("today_posts_expires_idx").on(t.expiresAt),
    // The /media route checks who may see a photo before serving it.
    index("today_posts_photo_key_idx").on(t.photoKey).where(sql`photo_key is not null`),
  ],
);

/** Hearts. Only the author hears about them, and nobody gets a number. */
export const todayLikes = pgTable(
  "today_likes",
  {
    todayId: uuid("today_id")
      .notNull()
      .references(() => todayPosts.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.todayId, t.userId] }), index("today_likes_user_idx").on(t.userId)],
);

export const postMedia = pgTable(
  "post_media",
  {
    id: id(),
    postId: uuid("post_id")
      .notNull()
      .references(() => posts.id, { onDelete: "cascade" }),
    position: smallint("position").notNull(),
    storageKey: text("storage_key").notNull(),
    thumbKey: text("thumb_key").notNull(),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    altText: text("alt_text").notNull().default(""),
    /** Dominant colour, used as the placeholder while the image loads. */
    color: text("color").notNull().default("#888888"),
    /** For a video. The keys above are then its cover, so whatever can show a photo can show it. */
    videoKey: text("video_key"),
    videoMs: integer("video_ms"),
    hasSound: boolean("has_sound").notNull().default(false),
    captions: jsonb("captions").$type<Caption[]>().notNull().default([]),
    createdAt: createdAt(),
  },
  (t) => [
    index("post_media_video_key_idx").on(t.videoKey).where(sql`video_key is not null`),
    index("post_media_post_idx").on(t.postId, t.position),
    // The /media route checks a blob's post is still visible before serving it.
    index("post_media_storage_key_idx").on(t.storageKey),
    index("post_media_thumb_key_idx").on(t.thumbKey),
  ],
);

export const videoState = pgEnum("video_state", ["converting", "ready", "failed"]);

/**
 * Videos that have been sent to us but not posted yet. They're converted while
 * their author writes. Posting one moves it to `post_media`; the rest are
 * erased after a day.
 */
export const videoUploads = pgTable(
  "video_uploads",
  {
    id: id(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    state: videoState("state").notNull().default("converting"),
    /** 0 to 100. */
    progress: smallint("progress").notNull().default(0),
    /** Why it failed, in words for its author. */
    problem: text("problem"),
    videoKey: text("video_key"),
    coverKey: text("cover_key"),
    thumbKey: text("thumb_key"),
    width: integer("width").notNull().default(0),
    height: integer("height").notNull().default(0),
    color: text("color").notNull().default("#888888"),
    videoMs: integer("video_ms").notNull().default(0),
    hasSound: boolean("has_sound").notNull().default(false),
    /** The server converting it says so every few seconds. If that stops, so did the server. */
    aliveAt: timestamp("alive_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [index("video_uploads_owner_idx").on(t.ownerId, t.id), index("video_uploads_video_key_idx").on(t.videoKey), index("video_uploads_cover_key_idx").on(t.coverKey), index("video_uploads_thumb_key_idx").on(t.thumbKey)],
);

/** An event as it was before a change. Times are ISO strings, because JSON has no dates. */
export type EventRevision = { title: string; place: string; startsAt: string; endsAt: string | null; timeZone: string };

/** Previous versions of edited posts. Edits leave receipts. */
export const postRevisions = pgTable(
  "post_revisions",
  {
    id: id(),
    postId: uuid("post_id")
      .notNull()
      .references(() => posts.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    contentWarning: text("content_warning"),
    /** What it said about the event, if it is one. */
    event: jsonb("event").$type<EventRevision>(),
    /** When this version was originally published. */
    publishedAt: timestamp("published_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("post_revisions_post_idx").on(t.postId, t.id)],
);

export const likes = pgTable(
  "likes",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    postId: uuid("post_id")
      .notNull()
      .references(() => posts.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("likes_user_post_uq").on(t.userId, t.postId),
    index("likes_user_idx").on(t.userId, newest(t.id)),
    index("likes_post_idx").on(t.postId),
  ],
);

export const bookmarks = pgTable(
  "bookmarks",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    postId: uuid("post_id")
      .notNull()
      .references(() => posts.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("bookmarks_user_post_uq").on(t.userId, t.postId),
    index("bookmarks_user_idx").on(t.userId, newest(t.id)),
  ],
);

export const follows = pgTable(
  "follows",
  {
    id: id(),
    followerId: uuid("follower_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    followeeId: uuid("followee_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** How much of them the follower wants in Home (see lib/feed-settings.ts). Private to the follower. */
    amount: text("amount").$type<Amount>().notNull().default("all"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("follows_pair_uq").on(t.followerId, t.followeeId),
    index("follows_followee_idx").on(t.followeeId, newest(t.id)),
    index("follows_follower_idx").on(t.followerId, newest(t.id)),
    check("follows_not_self", sql`follower_id <> followee_id`),
    check("follows_amount", sql`amount in ('all', 'no_reposts', 'daily')`),
  ],
);

/** What someone wants in their own Home. No row means the plain one: everything from the people they follow. */
export const feedSettings = pgTable("feed_settings", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  /** The row at the top for what people put in Today. */
  today: boolean("today").notNull().default(true),
  reposts: boolean("reposts").notNull().default(true),
  replies: boolean("replies").notNull().default(true),
  text: boolean("text").notNull().default(true),
  photos: boolean("photos").notNull().default(true),
  videos: boolean("videos").notNull().default(true),
  links: boolean("links").notNull().default(true),
  hiddenWords: text("hidden_words")
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
});

/** Hashtags whose posts someone wants in Home, whoever wrote them. */
export const topicFollows = pgTable(
  "topic_follows",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Lower-cased, without the leading "#", like post_hashtags.tag. */
    tag: text("tag").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.tag] })],
);

export const blocks = pgTable(
  "blocks",
  {
    id: id(),
    blockerId: uuid("blocker_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    blockedId: uuid("blocked_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("blocks_pair_uq").on(t.blockerId, t.blockedId),
    index("blocks_blocked_idx").on(t.blockedId),
  ],
);

export const mutes = pgTable(
  "mutes",
  {
    id: id(),
    muterId: uuid("muter_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    mutedId: uuid("muted_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("mutes_pair_uq").on(t.muterId, t.mutedId)],
);

export const postHashtags = pgTable(
  "post_hashtags",
  {
    postId: uuid("post_id")
      .notNull()
      .references(() => posts.id, { onDelete: "cascade" }),
    /** Lower-cased, without the leading "#". */
    tag: text("tag").notNull(),
    authorId: uuid("author_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.postId, t.tag] }),
    index("post_hashtags_tag_idx").on(t.tag, newest(t.postId)),
    index("post_hashtags_created_idx").on(t.createdAt),
  ],
);

export const mentions = pgTable(
  "mentions",
  {
    postId: uuid("post_id")
      .notNull()
      .references(() => posts.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.postId, t.userId] }), index("mentions_user_idx").on(t.userId)],
);

export const notificationType = pgEnum("notification_type", [
  "like",
  "repost",
  "reply",
  "quote",
  "mention",
  "follow",
  "event_change",
  "event_cancel",
  "today_like",
  "today_mention",
]);

export const notifications = pgTable(
  "notifications",
  {
    id: id(),
    recipientId: uuid("recipient_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: notificationType("type").notNull(),
    /** The post the notification is about (the liked post, the reply, ...). */
    postId: uuid("post_id").references(() => posts.id, { onDelete: "cascade" }),
    /** Or what it's about in Today. The news goes when that does. */
    todayId: uuid("today_id").references(() => todayPosts.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
    readAt: timestamp("read_at", { withTimezone: true }),
  },
  (t) => [
    index("notifications_recipient_idx").on(t.recipientId, newest(t.id)),
    index("notifications_unread_idx")
      .on(t.recipientId)
      .where(sql`read_at is null`),
    index("notifications_today_idx").on(t.todayId).where(sql`today_id is not null`),
  ],
);

export const lists = pgTable(
  "lists",
  {
    id: id(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    isPrivate: boolean("is_private").notNull().default(false),
    memberCount: integer("member_count").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index("lists_owner_idx").on(t.ownerId, newest(t.id))],
);

export const listMembers = pgTable(
  "list_members",
  {
    listId: uuid("list_id")
      .notNull()
      .references(() => lists.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.listId, t.userId] }), index("list_members_user_idx").on(t.userId)],
);

export const reportStatus = pgEnum("report_status", ["open", "actioned", "dismissed"]);

export const reports = pgTable(
  "reports",
  {
    id: id(),
    reporterId: uuid("reporter_id").references(() => users.id, { onDelete: "set null" }),
    postId: uuid("post_id").references(() => posts.id, { onDelete: "cascade" }),
    /** Something in Today. It isn't erased while this report is open. */
    todayId: uuid("today_id").references(() => todayPosts.id, { onDelete: "set null" }),
    /** Set when the club itself was reported. The subject is then its owner. */
    clubId: uuid("club_id").references(() => clubs.id, { onDelete: "cascade" }),
    subjectUserId: uuid("subject_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Rule code from src/lib/rules.ts */
    rule: text("rule").notNull(),
    /** The rule's priority when it was reported: 1 is urgent. Orders the queue. */
    priority: smallint("priority").notNull().default(3),
    details: text("details").notNull().default(""),
    status: reportStatus("status").notNull().default("open"),
    resolvedById: uuid("resolved_by_id").references(() => users.id, { onDelete: "set null" }),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("reports_queue_idx").on(t.status, t.priority, t.id),
    index("reports_post_idx").on(t.postId),
    index("reports_today_idx").on(t.todayId).where(sql`today_id is not null`),
  ],
);

/**
 * Files in storage that nothing points at any more. A key goes on in the same
 * transaction that lets go of the file, and comes off once it has really been
 * deleted (server/erasure.ts), so an outage can't leave a deleted photo behind.
 */
export const filesToErase = pgTable(
  "files_to_erase",
  {
    key: text("key").primaryKey(),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
    triedAt: timestamp("tried_at", { withTimezone: true }),
  },
  (t) => [index("files_to_erase_tried_idx").on(t.triedAt)],
);

export const moderationActionType = pgEnum("moderation_action_type", [
  "remove_post",
  "restore_post",
  "suspend_user",
  "unsuspend_user",
  "dismiss_report",
  "grant_role",
  "revoke_role",
  "change_signups",
  "remove_club",
  "restore_club",
  "remove_today",
  "restore_today",
  // From here on: done by a club's own mods, in their own club.
  "club_take_out_post",
  "club_put_back_post",
  "club_remove_member",
  "club_let_back_in",
  "club_add_mod",
  "club_remove_mod",
  "club_new_owner",
]);

/**
 * The public transparency log. Every moderator action lands here and is shown
 * on /transparency, including what club mods do in their own clubs. Moderators are not named publicly (to protect them from
 * harassment) but the id is kept for internal audit.
 */
export const moderationActions = pgTable(
  "moderation_actions",
  {
    id: id(),
    moderatorId: uuid("moderator_id").references(() => users.id, { onDelete: "set null" }),
    action: moderationActionType("action").notNull(),
    postId: uuid("post_id").references(() => posts.id, { onDelete: "set null" }),
    clubId: uuid("club_id").references(() => clubs.id, { onDelete: "set null" }),
    subjectUserId: uuid("subject_user_id").references(() => users.id, { onDelete: "set null" }),
    /** Snapshot so the log stays readable after the account is gone. */
    subjectUsername: text("subject_username").notNull(),
    rule: text("rule"),
    publicNote: text("public_note").notNull().default(""),
    createdAt: createdAt(),
  },
  (t) => [
    index("moderation_actions_created_idx").on(newest(t.id)),
    index("moderation_actions_club_idx").on(t.clubId, newest(t.id)).where(sql`club_id is not null`),
  ],
);
