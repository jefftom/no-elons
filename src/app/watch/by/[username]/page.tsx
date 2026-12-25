import type { Metadata } from "next";
import { WatchEmpty } from "@/components/watch/empty";
import { WatchViewer } from "@/components/watch/viewer";
import { feedQuery, type GridSource } from "@/lib/feed-source";
import { parseCursor, startingAt } from "@/lib/ids";
import { USERNAME_RE } from "@/lib/limits";
import { getViewerInfo } from "@/server/auth/viewer";
import { AppError } from "@/server/errors";
import { loadGrid } from "@/server/services/feeds";

type Props = { params: Promise<{ username: string }>; searchParams: Promise<{ from?: string }> };

const name = async (params: Props["params"]) => decodeURIComponent((await params).username).toLowerCase();

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const username = await name(params);
  return { title: USERNAME_RE.test(username) ? `Videos by @${username}` : "Watch" };
}

/** One person's videos, starting with the one you picked. */
export default async function WatchPersonPage({ params, searchParams }: Props) {
  const [user, { from }, viewer] = await Promise.all([name(params), searchParams, getViewerInfo()]);
  if (!USERNAME_RE.test(user)) return <WatchEmpty unavailable />;
  const source: GridSource = { feed: "videos", user };
  const start = parseCursor(from);
  const page = await loadGrid(source, viewer?.id ?? null, start && startingAt(start)).catch((err: unknown) => {
    if (err instanceof AppError && err.code === "not_found") return null;
    throw err;
  });
  if (!page) return <WatchEmpty unavailable />;
  if (!page.posts.length && !page.nextCursor) return <WatchEmpty person={user} />;
  return <WatchViewer viewer={viewer} page={page} query={feedQuery(source)} person={user} />;
}
