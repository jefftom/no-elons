import { inject } from "vitest";
import sharp from "sharp";
import { sql } from "@/server/db";
import { createUser } from "@/server/services/users";

export const dbAvailable = () => inject("dbAvailable");

export const PASSWORD = "a-strong-password";

let n = 0;
/** A fresh user with a unique username. */
export async function makeUser(prefix = "user") {
  n++;
  const username = `${prefix}${n}_${Math.random().toString(36).slice(2, 7)}`.slice(0, 20);
  return createUser({ username, displayName: `${prefix} ${n}`, email: `${username}@example.com`, password: PASSWORD }, { emailVerified: true });
}

/** A tiny real PNG. */
export function png(color = "#ff5a3c", width = 64, height = 48): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: color } }).png().toBuffer();
}

export async function truncateAll() {
  await sql`truncate users, clubs, club_members, club_bans, sessions, email_tokens, posts, events, event_guests, today_posts, today_likes, link_previews, post_media, post_revisions, likes, bookmarks, follows, feed_settings, topic_follows, blocks, mutes,
    post_hashtags, mentions, notifications, lists, list_members, reports, moderation_actions, invites, site_settings, files_to_erase, video_uploads restart identity cascade`;
}
