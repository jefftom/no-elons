/**
 * Feed skeletons. Each function answers "which posts, in what order?" with a
 * single indexed query, then hands the ids to hydration (see hydration.ts).
 *
 * The home timeline is fan-out-on-read: we ask Postgres for recent posts by
 * the people you follow. That's simple and correct up to a surprising scale;
 * docs/ARCHITECTURE.md § Timelines describes the hybrid fan-out-on-write
 * design we switch to when it isn't.
 *
 * Every feed is strictly reverse-chronological. That's a product promise
 * (see the Charter), not an implementation shortcut.
 */
import { and, asc, desc, eq, exists, gt, inArray, isNull, lt, not, notInArray, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { KINDS, mentionsAny, type Amount, type FeedSettings, type Kind } from "@/lib/feed-settings";
import type { FeedSource, GridSource, LiveSource } from "@/lib/feed-source";
import { LIMITS } from "@/lib/limits";
import { db } from "../db";
import { bookmarks, clubMembers, clubs, follows, likes, listMembers, postHashtags, posts, topicFollows, users } from "../db/schema";
import { AppError } from "../errors";
import type { FeedItem, FeedPage, PostView, ProfileView, UserSummary } from "../views";
import { getClub } from "./clubs";
import { getAmounts, getFeedSettings } from "./feed-settings";
import { assembleFeed, hydratePosts, type SkeletonRow } from "./hydration";
import { getList } from "./lists";
import { getRelationship, hiddenAuthorIds, profileContentHidden } from "./relationships";
import { getProfile } from "./users";

const live = () => and(isNull(posts.deletedAt), isNull(posts.removedAt));
/** What's posted in a club stays with the club, so feeds made of people leave it out. Reposting it is how it travels. */
const notInClub = () => isNull(posts.clubId);
const skeletonColumns = { id: posts.id, authorId: posts.authorId, repostOfId: posts.repostOfId };

function hiddenFilter(hidden: Set<string>): SQL | undefined {
  return hidden.size ? notInArray(posts.authorId, [...hidden]) : undefined;
}

async function page(
  rows: SkeletonRow[],
  limit: number,
  viewerId: string | null,
  hidden: Set<string>,
): Promise<FeedPage> {
  const slice = rows.slice(0, limit);
  const items = await assembleFeed(slice, viewerId, { hidden });
  return { items, nextCursor: rows.length > limit ? slice[slice.length - 1].id : null };
}

/** `since` keeps only posts newer than an id: "what's new above the post I'm looking at?" */
type FeedOptions = { since?: string };

/** How many pages of rows Home reads to fill one page, when hidden words keep taking posts out. */
const MAX_HOME_READS = 5;

/**
 * Home: you + everyone you follow, posts and reposts, newest first, minus what
 * you chose to leave out and plus your clubs and topics (lib/feed-settings.ts).
 * Your own posts are always in it. Settings pick posts; they never reorder them.
 */
export async function homeFeed(
  viewerId: string,
  cursor: string | null,
  limit: number = LIMITS.pageSize,
  { since }: FeedOptions = {},
): Promise<FeedPage> {
  const [hidden, settings, amounts] = await Promise.all([hiddenAuthorIds(viewerId), getFeedSettings(viewerId), getAmounts(viewerId)]);
  const mentionsHidden = mentionsAny(settings.hiddenWords);
  const items: FeedItem[] = [];
  const seen = new Set<string>();
  let at = cursor;

  for (let read = 0; read < MAX_HOME_READS; read++) {
    const { rows, tags, fromClubs } = await homeRows(viewerId, { hidden, settings, amounts, cursor: at, since, limit });
    const slice = rows.slice(0, limit);
    for (const item of await assembleFeed(slice, viewerId, { hidden })) {
      const mine = (item.repostedBy ?? item.post.author).id === viewerId;
      if (seen.has(item.post.id) || (!mine && mentionsHidden(visibleText(item.post)))) continue;
      if (items.length === limit) return { items, nextCursor: items[limit - 1].key };
      seen.add(item.post.id);
      const tag = tags.get(item.key);
      items.push(mine ? item : { ...item, why: item.repostedBy ? { kind: "repost" } : fromClubs.has(item.key) ? { kind: "club" } : tag ? { kind: "topic", tag } : { kind: "follow" } });
    }
    if (rows.length <= limit) return { items, nextCursor: null };
    at = slice[limit - 1].id;
    // Hidden words are checked against finished posts, so a page can come up short. Half a page is plenty.
    if (!settings.hiddenWords.length || items.length * 2 >= limit) break;
  }
  return { items, nextCursor: at };
}

/** Everything a post shows, for matching hidden words: its text, warning, picture descriptions, captions, link card and quote. */
function visibleText(post: PostView): string {
  const quote = post.quote && post.quote !== "unavailable" ? visibleText(post.quote) : "";
  return [post.event?.title, post.event?.place, post.body, post.contentWarning, ...post.media.flatMap((m) => [m.alt, ...(m.video?.captions.map((c) => c.text) ?? [])]), post.link?.title, post.link?.description, quote].filter(Boolean).join("\n");
}

const earlier = alias(posts, "earlier");
const original = alias(posts, "original");

/** Is a post one of these kinds? Undefined (no condition) when they're all wanted. */
function isKind(p: typeof posts | typeof earlier | typeof original, kinds: Kind[]): SQL | undefined {
  if (kinds.length === KINDS.length) return undefined;
  const hasLink = sql`${p.body} ~ 'https?://[^[:space:]<>]'`;
  const test: Record<Kind, SQL | undefined> = {
    photos: and(gt(p.mediaCount, 0), eq(p.hasVideo, false)),
    videos: eq(p.hasVideo, true),
    links: and(eq(p.mediaCount, 0), hasLink),
    text: and(eq(p.mediaCount, 0), not(hasLink)),
  };
  return or(...kinds.map((k) => test[k]));
}

type HomeQuery = {
  hidden: Set<string>;
  settings: FeedSettings;
  amounts: Map<string, Amount>;
  cursor: string | null;
  since?: string;
  limit: number;
};

type HomeRows = {
  rows: SkeletonRow[];
  /** Which topic let in the ones that aren't from people you follow. */
  tags: Map<string, string>;
  /** The ones a club you're in let in. */
  fromClubs: Set<string>;
};

/** The newest `limit + 1` rows for Home. */
async function homeRows(viewerId: string, { hidden, settings, amounts, cursor, since, limit }: HomeQuery): Promise<HomeRows> {
  const followees = db.select({ id: follows.followeeId }).from(follows).where(eq(follows.followerId, viewerId));
  const people = (amount: Amount) => [...amounts].filter(([, a]) => a === amount).map(([id]) => id);
  const daily = people("daily");
  const noReposts = people("no_reposts");
  const kinds = KINDS.filter((k) => settings[k]);
  const window = and(live(), hiddenFilter(hidden), cursor ? lt(posts.id, cursor) : undefined, since ? gt(posts.id, since) : undefined);

  // The author's previous post, which has to be from before today (UTC) for this one to be their first.
  const previous = db
    .select({ at: earlier.createdAt })
    .from(earlier)
    .where(
      and(
        eq(earlier.authorId, posts.authorId),
        lt(earlier.id, posts.id),
        isNull(earlier.replyToId),
        isNull(earlier.repostOfId),
        isNull(earlier.clubId),
        isNull(earlier.deletedAt),
        isNull(earlier.removedAt),
        isKind(earlier, kinds),
      ),
    )
    .orderBy(desc(earlier.id))
    .limit(1);
  const firstOfDay = and(
    isNull(posts.replyToId),
    isNull(posts.repostOfId),
    sql`coalesce(${previous} < date_trunc('day', ${posts.createdAt}, 'UTC'), true)`,
  );
  // A repost is whatever kind of post it shares.
  const shared = db.select({ id: original.id }).from(original).where(and(eq(original.id, posts.repostOfId), isKind(original, kinds)));
  const ofKind = isKind(posts, kinds) && sql`case when ${posts.repostOfId} is null then ${isKind(posts, kinds)} else ${exists(shared)} end`;

  const fromPeople = db
    .select(skeletonColumns)
    .from(posts)
    .where(
      and(
        window,
        or(eq(posts.authorId, viewerId), inArray(posts.authorId, followees)),
        or(
          eq(posts.authorId, viewerId),
          and(
            notInClub(),
            // Old-Twitter reply rule: only show replies when you follow (or are) the person being replied to.
            settings.replies
              ? or(isNull(posts.replyToId), eq(posts.replyToAuthorId, viewerId), inArray(posts.replyToAuthorId, followees))
              : isNull(posts.replyToId),
            settings.reposts ? undefined : isNull(posts.repostOfId),
            noReposts.length ? or(isNull(posts.repostOfId), notInArray(posts.authorId, noReposts)) : undefined,
            daily.length ? or(notInArray(posts.authorId, daily), firstOfDay) : undefined,
            ofKind,
          ),
        ),
      ),
    )
    .orderBy(desc(posts.id))
    .limit(limit + 1);

  // Posts, not replies, from the clubs they let in. Each club is walked newest first and stops when it has enough.
  const inClubs = db.execute<{ id: string; author_id: string }>(sql`
    select found.id, found.author_id
    from ${clubMembers}
    join ${clubs} on ${clubs.id} = ${clubMembers.clubId} and ${clubs.removedAt} is null
    cross join lateral (
      select ${posts.id} as id, ${posts.authorId} as author_id
      from ${posts}
      where ${and(
        eq(posts.clubId, clubMembers.clubId),
        isNull(posts.replyToId),
        isNull(posts.takenOutAt),
        window,
        // "One post a day" from someone means one, wherever it's posted.
        daily.length ? notInArray(posts.authorId, daily) : undefined,
        isKind(posts, kinds),
      )}
      order by ${posts.id} desc
      limit ${limit + 1}
    ) found
    where ${clubMembers.userId} = ${viewerId} and ${clubMembers.inHome}
    order by found.id desc
    limit ${limit + 1}
  `);

  // Posts, not replies, that carry a topic. Each topic is walked newest first and stops when it has enough.
  // OFFSET 0 keeps Postgres from flattening that walk, which for a busy topic means loading every post it ever had.
  const inTopics = db.execute<{ id: string; author_id: string; tag: string }>(sql`
    select distinct on (found.id) found.id, found.author_id, found.tag
    from ${topicFollows}
    cross join lateral (
      select ${posts.id} as id, ${posts.authorId} as author_id, ${topicFollows.tag} as tag
      from (
        select ${postHashtags.postId} as post_id from ${postHashtags}
        where ${and(eq(postHashtags.tag, topicFollows.tag), cursor ? lt(postHashtags.postId, cursor) : undefined, since ? gt(postHashtags.postId, since) : undefined)}
        order by ${postHashtags.postId} desc
        offset 0
      ) recent
      join ${posts} on ${posts.id} = recent.post_id
      where ${and(
        window,
        isNull(posts.replyToId),
        // "One post a day" from someone means one, whatever it's about.
        daily.length ? notInArray(posts.authorId, daily) : undefined,
        isKind(posts, kinds),
      )}
      order by recent.post_id desc
      limit ${limit + 1}
    ) found
    where ${topicFollows.userId} = ${viewerId}
    order by found.id desc, found.tag
    limit ${limit + 1}
  `);
  const [own, clubbed, tagged] = await Promise.all([fromPeople, inClubs, settings.topics.length ? inTopics : []]);
  const rows = new Map(own.map((r) => [r.id, r]));
  const add = <T extends { id: string; author_id: string }>(found: T[]): T[] =>
    found.filter((r) => {
      if (rows.has(r.id)) return false;
      rows.set(r.id, { id: r.id, authorId: r.author_id, repostOfId: null });
      return true;
    });
  const fromClubs = new Set(add([...clubbed]).map((r) => r.id));
  const tags = new Map(add([...tagged]).map((r) => [r.id, r.tag]));
  return { rows: [...rows.values()].sort((a, b) => (a.id < b.id ? 1 : -1)).slice(0, limit + 1), tags, fromClubs };
}

/** Everyone: the public timeline. Original posts only (no replies, no reposts, nothing from inside clubs). */
export async function everyoneFeed(
  viewerId: string | null,
  cursor: string | null,
  limit: number = LIMITS.pageSize,
  { since }: FeedOptions = {},
): Promise<FeedPage> {
  const hidden = await hiddenAuthorIds(viewerId);
  const rows = await db
    .select(skeletonColumns)
    .from(posts)
    .where(
      and(
        live(),
        isNull(posts.replyToId),
        isNull(posts.repostOfId),
        notInClub(),
        hiddenFilter(hidden),
        cursor ? lt(posts.id, cursor) : undefined,
        since ? gt(posts.id, since) : undefined,
      ),
    )
    .orderBy(desc(posts.id))
    .limit(limit + 1);
  return page(rows, limit, viewerId, hidden);
}

export type GridPage = { posts: PostView[]; nextCursor: string | null };

async function gridPage(rows: { id: string }[], limit: number, viewerId: string | null, hidden: Set<string>): Promise<GridPage> {
  const slice = rows.slice(0, limit);
  const views = await hydratePosts(
    slice.map((r) => r.id),
    viewerId,
    { hidden },
  );
  return {
    posts: slice.map((r) => views.get(r.id)).filter((p): p is PostView => !!p && p.state === "ok" && p.media.length > 0),
    nextCursor: rows.length > limit ? slice[slice.length - 1].id : null,
  };
}

/** The newest posts with photos, or with a video. Reposts are left out: the original is already in there. */
async function mediaPosts(kind: "photos" | "videos", from: SQL | undefined, viewerId: string | null, cursor: string | null, limit: number): Promise<GridPage> {
  const hidden = await hiddenAuthorIds(viewerId);
  const rows = await db
    .select({ id: posts.id })
    .from(posts)
    .where(
      and(
        live(),
        // Written out, not passed in, so Postgres can tell that its index for these fits.
        kind === "videos" ? sql`${posts.hasVideo}` : sql`${posts.mediaCount} > 0 and not ${posts.hasVideo}`,
        isNull(posts.repostOfId),
        from,
        hiddenFilter(hidden),
        cursor ? lt(posts.id, cursor) : undefined,
      ),
    )
    .orderBy(desc(posts.id))
    .limit(limit + 1);
  return gridPage(rows, limit, viewerId, hidden);
}

const followedBy = (viewerId: string) =>
  inArray(posts.authorId, db.select({ id: follows.followeeId }).from(follows).where(eq(follows.followerId, viewerId)));

/** Photos: an Instagram-style grid of photo posts, from everyone or from people you follow. */
export async function photosFeed(
  viewerId: string | null,
  scope: "everyone" | "following",
  cursor: string | null,
  limit: number = LIMITS.gridPageSize,
): Promise<GridPage> {
  const following = scope === "following" && viewerId ? or(eq(posts.authorId, viewerId), followedBy(viewerId)) : undefined;
  return mediaPosts("photos", and(notInClub(), following), viewerId, cursor, limit);
}

/**
 * Watch: videos, one after another. Following is only the people you follow,
 * not you: you've seen yours. The words you've hidden from Home stay out of it too.
 */
export async function watchFeed(
  viewerId: string | null,
  scope: "everyone" | "following",
  cursor: string | null,
  limit: number = LIMITS.pageSize,
): Promise<GridPage> {
  if (scope === "everyone" || !viewerId) return mediaPosts("videos", notInClub(), viewerId, cursor, limit);
  const [found, settings] = await Promise.all([
    mediaPosts("videos", and(notInClub(), followedBy(viewerId)), viewerId, cursor, limit),
    getFeedSettings(viewerId),
  ]);
  const mentionsHidden = mentionsAny(settings.hiddenWords);
  return { ...found, posts: found.posts.filter((p) => !mentionsHidden(visibleText(p))) };
}

export type ProfileTab = "posts" | "replies";

/** A profile's Posts tab (posts + reposts, no replies) or Replies tab (everything they wrote). */
export async function profileFeed(
  profileId: string,
  viewerId: string | null,
  tab: ProfileTab,
  cursor: string | null,
  limit: number = LIMITS.pageSize,
): Promise<FeedPage> {
  const hidden = await hiddenAuthorIds(viewerId);
  const rows = await db
    .select(skeletonColumns)
    .from(posts)
    .where(
      and(
        live(),
        eq(posts.authorId, profileId),
        tab === "posts" ? isNull(posts.replyToId) : isNull(posts.repostOfId),
        cursor ? lt(posts.id, cursor) : undefined,
      ),
    )
    .orderBy(desc(posts.id))
    .limit(limit + 1);
  return page(rows, limit, viewerId, hidden);
}

/** A profile's photo grid. */
export async function profileGrid(
  profileId: string,
  viewerId: string | null,
  cursor: string | null,
  limit: number = LIMITS.gridPageSize,
): Promise<GridPage> {
  return mediaPosts("photos", eq(posts.authorId, profileId), viewerId, cursor, limit);
}

/** A profile's videos, for the grid and for watching them one after another. */
export async function profileVideos(
  profileId: string,
  viewerId: string | null,
  cursor: string | null,
  limit: number = LIMITS.gridPageSize,
): Promise<GridPage> {
  return mediaPosts("videos", eq(posts.authorId, profileId), viewerId, cursor, limit);
}

/** Posts a user liked — only ever shown to that user (likes are private on NoElons). */
export async function likesFeed(viewerId: string, cursor: string | null, limit: number = LIMITS.pageSize): Promise<FeedPage> {
  return savedFeed(viewerId, "likes", cursor, limit);
}

export async function bookmarksFeed(viewerId: string, cursor: string | null, limit: number = LIMITS.pageSize): Promise<FeedPage> {
  return savedFeed(viewerId, "bookmarks", cursor, limit);
}

async function savedFeed(viewerId: string, kind: "likes" | "bookmarks", cursor: string | null, limit: number): Promise<FeedPage> {
  const table = kind === "likes" ? likes : bookmarks;
  const hidden = await hiddenAuthorIds(viewerId);
  const rows = await db
    .select({ edgeId: table.id, postId: table.postId })
    .from(table)
    .where(and(eq(table.userId, viewerId), cursor ? lt(table.id, cursor) : undefined))
    .orderBy(desc(table.id))
    .limit(limit + 1);
  const slice = rows.slice(0, limit);
  const items = await assembleFeed(
    slice.map((r) => ({ id: r.postId, authorId: "", repostOfId: null })),
    viewerId,
    { hidden },
  );
  return { items, nextCursor: rows.length > limit ? slice[slice.length - 1].edgeId : null };
}

export async function hashtagFeed(tag: string, viewerId: string | null, cursor: string | null, limit: number = LIMITS.pageSize): Promise<FeedPage> {
  const hidden = await hiddenAuthorIds(viewerId);
  const rows = await db
    .select(skeletonColumns)
    .from(postHashtags)
    .innerJoin(posts, eq(posts.id, postHashtags.postId))
    .where(
      and(
        eq(postHashtags.tag, tag.toLowerCase()),
        live(),
        hiddenFilter(hidden),
        cursor ? lt(posts.id, cursor) : undefined,
      ),
    )
    .orderBy(desc(posts.id))
    .limit(limit + 1);
  return page(rows, limit, viewerId, hidden);
}

/** Full-text search over posts, newest first (we don't rank by "engagement"). */
export async function searchPosts(query: string, viewerId: string | null, cursor: string | null, limit: number = LIMITS.pageSize): Promise<FeedPage> {
  const q = query.trim();
  if (!q) return { items: [], nextCursor: null };
  const hidden = await hiddenAuthorIds(viewerId);
  const rows = await db
    .select(skeletonColumns)
    .from(posts)
    .where(
      and(
        live(),
        isNull(posts.repostOfId),
        sql`${posts.search} @@ websearch_to_tsquery('simple', ${q})`,
        hiddenFilter(hidden),
        cursor ? lt(posts.id, cursor) : undefined,
      ),
    )
    .orderBy(desc(posts.id))
    .limit(limit + 1);
  return page(rows, limit, viewerId, hidden);
}

/** A list's timeline: posts and reposts by its members (old-Twitter Lists). */
export async function listFeed(listId: string, viewerId: string | null, cursor: string | null, limit: number = LIMITS.pageSize): Promise<FeedPage> {
  const hidden = await hiddenAuthorIds(viewerId);
  const members = db.select({ id: listMembers.userId }).from(listMembers).where(eq(listMembers.listId, listId));
  const rows = await db
    .select(skeletonColumns)
    .from(posts)
    .where(
      and(
        live(),
        inArray(posts.authorId, members),
        notInClub(),
        or(isNull(posts.replyToId), inArray(posts.replyToAuthorId, members)),
        hiddenFilter(hidden),
        cursor ? lt(posts.id, cursor) : undefined,
      ),
    )
    .orderBy(desc(posts.id))
    .limit(limit + 1);
  return page(rows, limit, viewerId, hidden);
}

/** A club's timeline: what its members posted in it, minus replies and what its mods took out. */
export async function clubFeed(clubId: string, viewerId: string | null, cursor: string | null, limit: number = LIMITS.pageSize): Promise<FeedPage> {
  const hidden = await hiddenAuthorIds(viewerId);
  const rows = await db
    .select(skeletonColumns)
    .from(posts)
    .where(and(eq(posts.clubId, clubId), isNull(posts.replyToId), isNull(posts.takenOutAt), live(), hiddenFilter(hidden), cursor ? lt(posts.id, cursor) : undefined))
    .orderBy(desc(posts.id))
    .limit(limit + 1);
  const { items, nextCursor } = await page(rows, limit, viewerId, hidden);
  return { items: items.map((item) => ({ ...item, inPlace: true })), nextCursor };
}

function requireViewerId(viewerId: string | null): string {
  if (!viewerId) throw new AppError("Sign in to see that.", "forbidden");
  return viewerId;
}

/** The same gate the profile pages apply: nothing across a block, nothing from a suspended account. */
async function visibleProfile(username: string, viewerId: string | null): Promise<ProfileView> {
  const profile = await getProfile(username);
  if (!profile || profileContentHidden(profile, await getRelationship(viewerId, profile.id))) {
    throw new AppError("That profile isn't available.", "not_found");
  }
  return profile;
}

/**
 * One page of any feed, by name. This is what infinite scroll calls, so it
 * repeats every permission check its page makes instead of trusting the caller.
 */
export async function loadFeed(source: FeedSource, viewerId: string | null, cursor: string | null): Promise<FeedPage> {
  switch (source.feed) {
    case "home":
      return homeFeed(requireViewerId(viewerId), cursor);
    case "everyone":
      return everyoneFeed(viewerId, cursor);
    case "likes":
      return likesFeed(requireViewerId(viewerId), cursor);
    case "bookmarks":
      return bookmarksFeed(requireViewerId(viewerId), cursor);
    case "profile":
      return profileFeed((await visibleProfile(source.user, viewerId)).id, viewerId, "posts", cursor);
    case "replies":
      return profileFeed((await visibleProfile(source.user, viewerId)).id, viewerId, "replies", cursor);
    case "tag":
      return hashtagFeed(source.tag, viewerId, cursor);
    case "search":
      return searchPosts(source.q, viewerId, cursor);
    case "club": {
      const club = await getClub(source.club, viewerId);
      if (!club) throw new AppError("That club isn't available.", "not_found");
      return clubFeed(club.id, viewerId, cursor);
    }
    case "list": {
      const list = await getList(source.list, viewerId);
      if (!list) throw new AppError("That list doesn't exist.", "not_found");
      return listFeed(list.id, viewerId, cursor);
    }
  }
}

/** `loadFeed` for photo grids and for Watch. */
export async function loadGrid(source: GridSource, viewerId: string | null, cursor: string | null): Promise<GridPage> {
  switch (source.feed) {
    case "photos":
      return photosFeed(viewerId, "everyone", cursor);
    case "photos-following":
      return photosFeed(requireViewerId(viewerId), "following", cursor);
    case "grid":
      return profileGrid((await visibleProfile(source.user, viewerId)).id, viewerId, cursor);
    case "videos":
      return profileVideos((await visibleProfile(source.user, viewerId)).id, viewerId, cursor);
    case "watch":
      return watchFeed(viewerId, "everyone", cursor);
    case "watch-following":
      return watchFeed(requireViewerId(viewerId), "following", cursor);
  }
}

export type NewPosts = { count: number; more: boolean; people: UserSummary[] };

/**
 * What has arrived above `since`. Runs the real feed instead of a COUNT(*), so
 * the pill never promises a post that hydration would then drop. When nothing
 * is new (the usual case) that's one indexed query.
 */
export async function newPosts(source: LiveSource, viewerId: string | null, since: string): Promise<NewPosts> {
  const page =
    source.feed === "home"
      ? await homeFeed(requireViewerId(viewerId), null, LIMITS.pageSize, { since })
      : await everyoneFeed(viewerId, null, LIMITS.pageSize, { since });
  const people = new Map<string, UserSummary>();
  for (const item of page.items) {
    const who = item.repostedBy ?? item.post.author;
    if (people.size < 3) people.set(who.id, who);
  }
  return { count: page.items.length, more: page.nextCursor !== null, people: [...people.values()] };
}

export type ThreadView = {
  ancestors: PostView[];
  post: PostView;
  /** The author's own follow-up replies (a 🧵), shown straight after the post. */
  selfThread: PostView[];
  replies: FeedItem[];
  nextCursor: string | null;
};

/**
 * A conversation: the chain of parents above a post, the post itself, and
 * its direct replies oldest-first (so the conversation reads top to bottom).
 */
export async function getThread(postId: string, viewerId: string | null, cursor: string | null = null, limit = 50): Promise<ThreadView | null> {
  const hidden = await hiddenAuthorIds(viewerId);
  const ancestorRows = await db.execute<{ id: string; depth: number }>(sql`
    with recursive chain(id, reply_to_id, depth) as (
      select id, reply_to_id, 0 from posts where id = ${postId}
      union all
      select p.id, p.reply_to_id, c.depth + 1
      from posts p join chain c on p.id = c.reply_to_id
      where c.depth < 40
    )
    select id, depth from chain order by depth desc
  `);
  if (!ancestorRows.length) return null;

  const ids = ancestorRows.map((r) => r.id);
  const views = await hydratePosts(ids, viewerId, { hidden });
  const post = views.get(postId);
  if (!post) return null;

  // Self-thread: follow the author's earliest reply-to-themselves, then theirs, and so on.
  const chainRows =
    post.state === "ok" && !cursor
      ? await db.execute<{ id: string }>(sql`
          with recursive chain(id, depth) as (
            (select id, 1 from posts
              where reply_to_id = ${postId} and author_id = ${post.author.id}
                and deleted_at is null and removed_at is null and taken_out_at is null
              order by id limit 1)
            union all
            select next.id, chain.depth + 1 from chain
            cross join lateral (
              select id from posts
              where reply_to_id = chain.id and author_id = ${post.author.id}
                and deleted_at is null and removed_at is null and taken_out_at is null
              order by id limit 1
            ) next
            where chain.depth < 25
          )
          select id from chain order by depth
        `)
      : [];
  const chainIds = chainRows.map((r) => r.id);
  const chainViews = await hydratePosts(chainIds, viewerId, { hidden });
  const selfThread = chainIds.map((id) => chainViews.get(id)).filter((p): p is PostView => !!p && p.state === "ok");

  const replyRows = await db
    .select(skeletonColumns)
    .from(posts)
    .innerJoin(users, eq(users.id, posts.authorId))
    .where(
      and(
        eq(posts.replyToId, postId),
        live(),
        isNull(posts.takenOutAt),
        isNull(users.suspendedAt),
        hiddenFilter(hidden),
        chainIds.length ? notInArray(posts.id, chainIds) : undefined,
        cursor ? gt(posts.id, cursor) : undefined,
      ),
    )
    .orderBy(asc(posts.id))
    .limit(limit + 1);
  const slice = replyRows.slice(0, limit);
  const replies = await assembleFeed(slice, viewerId, { hidden });

  return {
    ancestors: ids.filter((id) => id !== postId).map((id) => views.get(id)).filter((p): p is PostView => !!p),
    post,
    selfThread,
    replies,
    nextCursor: replyRows.length > limit ? slice[slice.length - 1].id : null,
  };
}

/** A single post (for quote previews in the composer, edit pages, etc.). */
export async function getPost(postId: string, viewerId: string | null): Promise<PostView | null> {
  const views = await hydratePosts([postId], viewerId);
  return views.get(postId) ?? null;
}

/** Repost rows have their own ids; links to them should land on the original. */
export async function resolveRepost(postId: string): Promise<string | null> {
  const [row] = await db.select({ repostOfId: posts.repostOfId }).from(posts).where(eq(posts.id, postId));
  return row?.repostOfId ?? null;
}
