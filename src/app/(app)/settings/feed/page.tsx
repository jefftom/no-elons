import { PageHeader } from "@/components/page-header";
import { requireViewer } from "@/server/auth/viewer";
import { clubsOf } from "@/server/services/clubs";
import { trendingHashtags } from "@/server/services/discovery";
import { getFeedSettings, limitedPeople } from "@/server/services/feed-settings";
import { FeedControls } from "./feed-controls";

export const metadata = { title: "Your feed" };

export default async function YourFeedPage() {
  const viewer = await requireViewer("/settings/feed");
  const [settings, people, clubs, trends] = await Promise.all([getFeedSettings(viewer.id), limitedPeople(viewer.id), clubsOf(viewer.id), trendingHashtags(6)]);
  return (
    <>
      <PageHeader title="Your feed" subtitle="You decide what goes into Home" back />
      <FeedControls settings={settings} people={people} clubs={clubs.map(({ id, handle, name, inHome }) => ({ id, handle, name, inHome }))} suggestions={trends.map((t) => t.tag).filter((t) => !settings.topics.includes(t))} />
    </>
  );
}
