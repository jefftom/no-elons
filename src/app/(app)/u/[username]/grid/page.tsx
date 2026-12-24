import { notFound } from "next/navigation";
import { Camera } from "lucide-react";
import { EmptyState, PhotoFeed } from "@/components/feed";
import { profileGrid } from "@/server/services/feeds";
import { parseCursor } from "@/lib/ids";
import { loadProfile } from "../data";

type Props = { params: Promise<{ username: string }>; searchParams: Promise<{ cursor?: string }> };

export default async function ProfileGridPage({ params, searchParams }: Props) {
  const { username } = await params;
  const data = await loadProfile(username);
  if (!data) notFound();
  if (data.hiddenContent) return null;
  const { profile, viewer } = data;
  const cursor = parseCursor((await searchParams).cursor);
  const page = await profileGrid(profile.id, viewer?.id ?? null, cursor);
  return (
    <PhotoFeed
      page={page}
      source={{ feed: "grid", user: profile.username }}
      viewer={viewer}
      basePath={`/@${profile.username}/grid`}
      hasCursor={!!cursor}
      empty={
        <EmptyState title="No photos yet" icon={<Camera />}>
          {viewer?.id === profile.id ? "Photos you post show up here as a grid." : `When @${profile.username} posts photos, they'll appear here.`}
        </EmptyState>
      }
    />
  );
}
