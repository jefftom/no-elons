import { TodayEmpty } from "@/components/today/empty";
import { TodayViewer } from "@/components/today/viewer";
import { requireViewer } from "@/server/auth/viewer";
import { todayOf } from "@/server/services/today";

type Props = { params: Promise<{ username: string }>; searchParams: Promise<{ item?: string }> };

/** What one person has up. */
export default async function PersonTodayPage({ params, searchParams }: Props) {
  const [{ username }, { item }] = await Promise.all([params, searchParams]);
  const viewer = await requireViewer(`/today/${username}`);
  const today = await todayOf(viewer.id, decodeURIComponent(username));
  if (!today) return <TodayEmpty own={username.toLowerCase() === viewer.username} />;
  return <TodayViewer viewer={{ id: viewer.id, isModerator: viewer.role !== "user" }} people={[today]} item={item} />;
}
