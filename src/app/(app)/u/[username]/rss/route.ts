import { profileFeed } from "@/server/services/feeds";
import { getProfile } from "@/server/services/users";
import { eventWhen } from "@/lib/events";
import { shorten } from "@/lib/text";

/** Every profile has an RSS feed. Your audience shouldn't be locked in either. */
function escapeXml(s: string): string {
  return s.replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]!);
}

export async function GET(_req: Request, { params }: { params: Promise<{ username: string }> }) {
  const { username } = await params;
  const profile = await getProfile(username);
  if (!profile || profile.suspended) return new Response("Not found", { status: 404 });
  const origin = process.env.PUBLIC_URL ?? "http://localhost:3000";
  const abs = (url: string) => escapeXml(new URL(url, origin).toString());
  const page = await profileFeed(profile.id, null, "posts", null, 30);

  const items = page.items
    .filter((i) => !i.repostedBy)
    .map(({ post }) => {
      const link = `${origin}/p/${post.id}`;
      const event = post.event && [post.event.title, `${post.event.cancelled ? "Cancelled: " : ""}${eventWhen(post.event, null)}`, post.event.place];
      const text = post.contentWarning ? `[CW: ${post.contentWarning}]` : [...(event ?? []), post.body].filter(Boolean).join("\n");
      const images = post.contentWarning
        ? ""
        : post.media
            .map((m) => {
              const picture = `<img src="${abs(m.url)}" alt="${escapeXml(m.alt)}"/>`;
              // Readers that can't play it show what's inside: the cover, which opens it.
              return m.video ? `<p><video controls="controls" preload="none" poster="${abs(m.url)}" src="${abs(m.video.url)}"><a href="${abs(m.video.url)}">${picture}</a></video></p>` : `<p>${picture}</p>`;
            })
            .join("");
      const html = `<p>${escapeXml(text).replace(/\n/g, "<br/>")}</p>${images}`;
      return `<item>
  <title>${escapeXml(shorten(text, 80) || (post.media[0]?.video ? "Video" : "Photo"))}</title>
  <link>${link}</link>
  <guid isPermaLink="true">${link}</guid>
  <pubDate>${post.createdAt.toUTCString()}</pubDate>
  <description><![CDATA[${html}]]></description>
</item>`;
    })
    .join("\n");

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
<channel>
  <title>${escapeXml(profile.displayName)} (@${profile.username}) on NoElons</title>
  <link>${origin}/@${profile.username}</link>
  <atom:link href="${origin}/@${profile.username}/rss" rel="self" type="application/rss+xml"/>
  <description>${escapeXml(profile.bio || `Posts by @${profile.username}`)}</description>
  <language>en</language>
${items}
</channel>
</rss>`;
  return new Response(xml, {
    headers: { "Content-Type": "application/rss+xml; charset=utf-8", "Cache-Control": "public, max-age=300" },
  });
}
