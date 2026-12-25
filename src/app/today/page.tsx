import { TodayEmpty } from "@/components/today/empty";
import { TodayViewer } from "@/components/today/viewer";
import { requireViewer } from "@/server/auth/viewer";
import { todayFeed } from "@/server/services/today";

/** Everyone you follow who has something up, one after another, newest first. */
export default async function TodayPage({ searchParams }: { searchParams: Promise<{ from?: string }> }) {
  const viewer = await requireViewer("/today");
  const { from } = await searchParams;
  const feed = await todayFeed(viewer.id);
  const people = feed.people.filter((p) => p.person.id !== viewer.id);
  if (!people.length) return <TodayEmpty everyone />;
  const start = Math.max(0, people.findIndex((p) => p.person.username === from));
  return <TodayViewer viewer={{ id: viewer.id, isModerator: viewer.role !== "user" }} people={people} start={start} everyone={{ more: feed.more }} />;
}
