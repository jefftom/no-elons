/**
 * View models: the shapes the UI renders. Services produce these; components
 * consume them. Nothing here touches the database, so the same views can be
 * served from a JSON API or ActivityPub later.
 */
import type { Caption } from "@/lib/captions";
import type { Amount, Why } from "@/lib/feed-settings";
import type { Paper } from "@/lib/today";
import type { linkPreviews, users } from "./db/schema";
import { mediaUrl } from "./storage";

export type Role = "user" | "moderator" | "admin";

export type UserSummary = {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  role: Role;
};

export type ProfileView = UserSummary & {
  bio: string;
  location: string;
  website: string;
  bannerUrl: string | null;
  followerCount: number;
  followingCount: number;
  postCount: number;
  createdAt: Date;
  suspended: boolean;
  pinnedPostId: string | null;
};

export type MediaView = {
  id: string;
  url: string;
  thumbUrl: string;
  width: number;
  height: number;
  alt: string;
  color: string;
  /** Set when this is a video. Everything above then describes its cover. */
  video: { url: string; ms: number; sound: boolean; captions: Caption[] } | null;
};

export type LinkView = {
  /** Where the card goes. */
  url: string;
  /** The site it goes to. Always from `url`, never from what the page calls itself. */
  host: string;
  title: string;
  description: string;
  image: { url: string; width: number; height: number; color: string } | null;
};

/** The club a post is in, as its card shows it. */
export type PostClub = {
  id: string;
  handle: string;
  name: string;
  /** The club's mods took it out. */
  takenOut: boolean;
  /** Closed clubs can be read, but nobody can reply in them. */
  closed: boolean;
  /** You're in the club, so you can reply. */
  joined: boolean;
  /** You run the club, so you can take it out or put it back. */
  canModerate: boolean;
};

/** The time and place of a post that's an event. */
export type EventView = {
  title: string;
  place: string;
  startsAt: Date;
  endsAt: Date | null;
  /** The clock those times are on, as an IANA name. */
  timeZone: string;
  cancelled: boolean;
  /** Goes up with every change. Calendar apps use it to tell which copy is newer. */
  revision: number;
  goingCount: number;
  /** You said you're going. */
  going: boolean;
};

/** Something in Today. Only its author ever hears about hearts, so there's no count to show. */
export type TodayItem = {
  id: string;
  body: string;
  contentWarning: string | null;
  photo: { url: string; width: number; height: number; color: string; alt: string } | null;
  /** What the words are on when there's no photo. */
  paper: Paper;
  createdAt: Date;
  expiresAt: Date;
  /** The rule moderators removed it for. Nobody but its author finds one of these. */
  removedFor: string | null;
  liked: boolean;
};

/** What one person has in Today, oldest first. */
export type TodayPerson = { person: UserSummary; items: TodayItem[] };

export type PostState = "ok" | "deleted" | "removed" | "unavailable";

export type PostView = {
  id: string;
  author: UserSummary;
  body: string;
  contentWarning: string | null;
  createdAt: Date;
  editedAt: Date | null;
  state: PostState;
  removalRule: string | null;
  replyTo: { postId: string | null; username: string | null } | null;
  threadRootId: string | null;
  club: PostClub | null;
  /** The quoted post (one level deep), or "unavailable" if it was deleted/blocked. */
  quote: PostView | "unavailable" | null;
  media: MediaView[];
  link: LinkView | null;
  event: EventView | null;
  counts: { likes: number; reposts: number; replies: number; quotes: number };
  /** Null when logged out. */
  viewer: { liked: boolean; reposted: boolean; bookmarked: boolean } | null;
};

export type EventPost = PostView & { event: EventView };

export type FeedItem = {
  /** Unique per feed row (a repost and its original are different rows). */
  key: string;
  post: PostView;
  repostedBy?: UserSummary;
  pinned?: boolean;
  /** Shown on its club's own page, so the card needn't say which club it's in. */
  inPlace?: boolean;
  /** Home only: the rule that let it in. Not set on your own posts. */
  why?: Why;
};

export type FeedPage = { items: FeedItem[]; nextCursor: string | null };

export type Relationship = {
  following: boolean;
  followedBy: boolean;
  blocking: boolean;
  blockedBy: boolean;
  muting: boolean;
  /** How much of them you chose to see in Home. Null if you don't follow them. */
  amount: Amount | null;
};

type UserRow = typeof users.$inferSelect;

export function toUserSummary(u: Pick<UserRow, "id" | "username" | "displayName" | "avatarKey" | "role">): UserSummary {
  return {
    id: u.id,
    username: u.username,
    displayName: u.displayName,
    avatarUrl: mediaUrl(u.avatarKey),
    role: u.role,
  };
}

/**
 * For lists of people someone picked themselves. A suspended account has to
 * stay on them, or it couldn't be taken off, but as nothing more than a username.
 */
export function toPickedSummary(u: Parameters<typeof toUserSummary>[0] & Pick<UserRow, "suspendedAt">): UserSummary {
  const summary = toUserSummary(u);
  return u.suspendedAt ? { ...summary, displayName: u.username, avatarUrl: null } : summary;
}

export function toLinkView(row: typeof linkPreviews.$inferSelect): LinkView | null {
  if (!row.title) return null;
  return {
    url: row.finalUrl,
    host: new URL(row.finalUrl).hostname.replace(/^www\./, ""),
    title: row.title,
    description: row.description,
    image: row.imageKey
      ? { url: mediaUrl(row.imageKey)!, width: row.imageWidth ?? 0, height: row.imageHeight ?? 0, color: row.imageColor ?? "#888888" }
      : null,
  };
}

export function toProfileView(u: UserRow): ProfileView {
  return {
    ...toUserSummary(u),
    bio: u.bio,
    location: u.location,
    website: u.website,
    bannerUrl: mediaUrl(u.bannerKey),
    followerCount: u.followerCount,
    followingCount: u.followingCount,
    postCount: u.postCount,
    createdAt: u.createdAt,
    suspended: !!u.suspendedAt,
    pinnedPostId: u.pinnedPostId,
  };
}
