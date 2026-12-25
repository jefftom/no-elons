import { notFound } from "next/navigation";
import { Clapperboard } from "lucide-react";
import { EmptyState, PhotoFeed } from "@/components/feed";
import { profileVideos } from "@/server/services/feeds";
import { parseCursor } from "@/lib/ids";
import { loadProfile } from "../data";

type Props = { params: Promise<{ username: string }>; searchParams: Promise<{ cursor?: string }> };

export default async function ProfileVideosPage({ params, searchParams }: Props) {
  const { username } = await params;
  const data = await loadProfile(username);
  if (!data) notFound();
  if (data.hiddenContent) return null;
  const { profile, viewer } = data;
  const cursor = parseCursor((await searchParams).cursor);
  const page = await profileVideos(profile.id, viewer?.id ?? null, cursor);
  return (
    <PhotoFeed
      page={page}
      source={{ feed: "videos", user: profile.username }}
      viewer={viewer}
      basePath={`/@${profile.username}/videos`}
      hasCursor={!!cursor}
      empty={
        <EmptyState title="No videos yet" icon={<Clapperboard />}>
          {viewer?.id === profile.id ? "Videos you post show up here." : `When @${profile.username} posts videos, they'll appear here.`}
        </EmptyState>
      }
    />
  );
}
