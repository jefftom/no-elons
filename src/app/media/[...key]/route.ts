import { eq, sql } from "drizzle-orm";
import { getViewer } from "@/server/auth/viewer";
import { db } from "@/server/db";
import { users } from "@/server/db/schema";
import { photoExpiry } from "@/server/services/today";
import { isValidKey, storage } from "@/server/storage";

/**
 * The only way to a member's file. A key's bytes never change (a new upload
 * always gets a new UUID), but availability can: photos on posts that moderators
 * removed, and everything a suspended account uploaded, stop being served.
 * That's why the bucket behind this must be private, and why a CDN has to get
 * its copies from here.
 */
async function isVisible(key: string): Promise<boolean> {
  if (key.startsWith("l/")) return linkImageVisible(key);
  if (isProfileImage(key)) return profileImageVisible(key);
  if (!key.startsWith("p/")) return false;
  const [row] = await db.execute<{ ok: boolean }>(sql`
    select (p.deleted_at is null and p.removed_at is null and u.suspended_at is null) as ok
    from post_media m
    join posts p on p.id = m.post_id
    join users u on u.id = p.author_id
    where m.storage_key = ${key} or m.thumb_key = ${key}
    limit 1
  `);
  return row?.ok === true;
}

/** Avatars are kept under a/, banners under b/. */
const isProfileImage = (key: string) => key.startsWith("a/") || key.startsWith("b/");

async function profileImageVisible(key: string): Promise<boolean> {
  const column = key.startsWith("a/") ? users.avatarKey : users.bannerKey;
  const [owner] = await db.select({ suspendedAt: users.suspendedAt }).from(users).where(eq(column, key)).limit(1);
  return !!owner && !owner.suspendedAt;
}

/** Moderators judge an account by its picture too, so they can still see it after a suspension. */
async function viewerModerates(): Promise<boolean> {
  const viewer = await getViewer();
  return viewer?.role === "moderator" || viewer?.role === "admin";
}

/** Not kept anywhere, so an image is back as soon as moderators put it back. */
const notFound = () => new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });

/** Several posts can share a link card. Its image is up while one of them is, or while nobody has posted it yet. */
async function linkImageVisible(key: string): Promise<boolean> {
  const [row] = await db.execute<{ ok: boolean }>(sql`
    select count(p.id) = 0 or bool_or(p.deleted_at is null and p.removed_at is null and u.suspended_at is null) as ok
    from link_previews l
    left join posts p on p.link_preview_id = l.id
    left join users u on u.id = p.author_id
    where l.image_key = ${key}
    group by l.id
  `);
  return row?.ok === true;
}

/**
 * How long a browser may keep a photo from Today, in seconds: never past the
 * moment it goes, and ten minutes at most, because its author can delete it.
 * Null if this visitor can't see it. Only members can, so it's never cached for others.
 */
async function todayPhotoAge(key: string): Promise<number | null> {
  const viewer = await getViewer();
  const goneAt = viewer && (await photoExpiry(viewer.id, key));
  return goneAt ? Math.min(600, Math.max(0, Math.floor((goneAt.getTime() - Date.now()) / 1000))) : null;
}

/** What to tell the browser about keeping it. Null if this visitor can't have it. */
async function cacheRule(key: string): Promise<string | null> {
  // What only some people can see mustn't end up in a cache that others share.
  const moderatorsOnly = async () => ((await viewerModerates()) ? "private, no-store" : null);
  if (key.startsWith("t/")) {
    const age = await todayPhotoAge(key);
    return age === null ? moderatorsOnly() : `private, max-age=${age}`;
  }
  if (await isVisible(key)) return "public, max-age=86400";
  return isProfileImage(key) ? moderatorsOnly() : null;
}

export async function GET(_req: Request, { params }: { params: Promise<{ key: string[] }> }) {
  const key = (await params).key.join("/");
  if (!isValidKey(key)) return notFound();
  const cache = await cacheRule(key);
  if (!cache) return notFound();
  let data: Buffer | null;
  try {
    data = await storage.get(key);
  } catch (err) {
    console.error("[media] storage isn't working:", (err as Error).message);
    return new Response("Try again in a moment", { status: 503, headers: { "Cache-Control": "no-store", "Retry-After": "10" } });
  }
  if (!data) return notFound();
  return new Response(new Uint8Array(data), {
    headers: {
      "Content-Type": "image/webp",
      "Cache-Control": cache,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'",
    },
  });
}
