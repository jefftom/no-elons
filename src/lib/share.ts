import type { Metadata } from "next";
import type { PostView, ProfileView } from "@/server/views";
import { eventWhen } from "./events";
import { shorten } from "./text";

/** What other sites and chat apps show when someone shares a link to us. */
type Card = {
  title: string;
  /** The heading inside the card. The app's name is already there, so it can be shorter than the tab's title. */
  heading?: string;
  description: string;
  path: string;
  image?: { url: string; width?: number; height?: number; alt: string } | null;
  /** A wide picture above the text, instead of a small one beside it. */
  wide?: boolean;
  /** What the page is about. An ordinary web page unless it says otherwise. */
  about?: { type: "website" } | { type: "article"; publishedTime: string; modifiedTime?: string } | { type: "profile"; username: string };
};

export const SITE_IMAGE = { url: "/share.png", width: 1200, height: 630, alt: "NoElons: social media, minus the billionaire" };

export function shareCard({ title, heading = title, description, path, image, wide, about = { type: "website" } }: Card): Metadata {
  return {
    title,
    description,
    // The one true address, whatever ?cursor= or /u/ spelling it was reached by.
    alternates: { canonical: path },
    openGraph: {
      siteName: "NoElons",
      url: path,
      title: heading,
      description,
      images: [image ?? SITE_IMAGE],
      ...about,
    },
    twitter: { card: wide || !image ? "summary_large_image" : "summary" },
  };
}

function picture(u: { avatarUrl: string | null; displayName: string }): Card["image"] {
  return u.avatarUrl ? { url: u.avatarUrl, alt: `${u.displayName}'s profile picture` } : null;
}

export function profileCard(profile: ProfileView): Metadata {
  const path = `/@${profile.username}`;
  if (profile.suspended) {
    return { ...shareCard({ title: `@${profile.username}`, description: "This account is suspended.", path }), robots: { index: false } };
  }
  const card = shareCard({
    title: `${profile.displayName} (@${profile.username})`,
    description: shorten(profile.bio, 200) || `${profile.displayName} is on NoElons.`,
    path,
    image: picture(profile),
    about: { type: "profile", username: profile.username },
  });
  return { ...card, alternates: { ...card.alternates, types: { "application/rss+xml": `${path}/rss` } } };
}

/** `post` has to be loaded for a signed-out visitor: a card is seen by everyone. */
export function postCard(post: PostView | null): Metadata {
  if (!post || post.state !== "ok") return { title: "Post", robots: { index: false } };
  const { author, contentWarning, event, media } = post;
  // A content warning covers the photos too.
  const photo = contentWarning ? undefined : media[0];
  const text = contentWarning ? `Content warning: ${contentWarning}` : post.body || photo?.alt || (media.length > 1 ? `${media.length} photos` : media[0]?.video ? "A video" : "A photo");
  // Other sites keep a card for days, so it gives the date in full, never "tomorrow".
  const about = event && [event.cancelled ? "Cancelled" : "", eventWhen(event, null), event.place, post.body].filter(Boolean).join(" · ");
  return shareCard({
    title: event ? event.title : `${author.displayName}: “${shorten(text, 60)}”`,
    heading: event ? event.title : `${author.displayName} (@${author.username})`,
    description: shorten(about || text, 200),
    path: `/p/${post.id}`,
    image: photo ? { url: photo.url, width: photo.width, height: photo.height, alt: photo.alt } : picture(author),
    wide: !!photo,
    about: {
      type: "article",
      publishedTime: post.createdAt.toISOString(),
      ...(post.editedAt ? { modifiedTime: post.editedAt.toISOString() } : {}),
    },
  });
}
