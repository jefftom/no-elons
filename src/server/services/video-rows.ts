/** The rows behind videos that aren't posted yet, for the services that post and delete. Converting is in videos.ts. */
import { and, eq } from "drizzle-orm";
import { isUuid } from "@/lib/ids";
import type { Executor } from "../db";
import { videoUploads } from "../db/schema";
import { AppError } from "../errors";

export type VideoUpload = typeof videoUploads.$inferSelect;

export const uploadFiles = (u: VideoUpload) => [u.videoKey, u.coverKey, u.thumbKey];

/** Takes a finished video for a post, in the transaction that makes the post. From then on it's the post's. */
export async function claimVideo(tx: Executor, ownerId: string, id: string): Promise<VideoUpload & { videoKey: string; coverKey: string; thumbKey: string }> {
  const [u] = isUuid(id)
    ? await tx.delete(videoUploads).where(and(eq(videoUploads.id, id), eq(videoUploads.ownerId, ownerId), eq(videoUploads.state, "ready"))).returning()
    : [];
  if (!u?.videoKey || !u.coverKey || !u.thumbKey) throw new AppError("That video isn't ready, or it's in a post already. Send it again.");
  return { ...u, videoKey: u.videoKey, coverKey: u.coverKey, thumbKey: u.thumbKey };
}

/** Everything someone has sent us but not posted, for when their account goes. */
export async function unpostedFiles(tx: Executor, ownerId: string): Promise<Array<string | null>> {
  return (await tx.select().from(videoUploads).where(eq(videoUploads.ownerId, ownerId))).flatMap(uploadFiles);
}
