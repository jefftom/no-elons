import { Images } from "lucide-react";
import { EmptyState, PhotoFeed } from "@/components/feed";
import { PageHeader } from "@/components/page-header";
import { Tabs } from "@/components/tabs";
import type { ViewerInfo } from "@/components/types";
import type { GridSource } from "@/lib/feed-source";
import type { GridPage } from "@/server/services/feeds";

export function PhotosView({
  page,
  source,
  viewer,
  basePath,
  hasCursor,
}: {
  page: GridPage;
  source: GridSource;
  viewer: ViewerInfo | null;
  basePath: string;
  hasCursor: boolean;
}) {
  return (
    <>
      <PageHeader title="Photos" subtitle="Newest first, square and simple">
        {viewer ? (
          <Tabs
            tabs={[
              { href: "/photos", label: "Everyone", exact: true },
              { href: "/photos/following", label: "Following" },
            ]}
          />
        ) : null}
      </PageHeader>
      <PhotoFeed
        page={page}
        source={source}
        viewer={viewer}
        basePath={basePath}
        hasCursor={hasCursor}
        empty={
          <EmptyState title="No photos yet" icon={<Images />}>
            Photo posts show up here as a grid. Add one from the composer — we strip location data automatically.
          </EmptyState>
        }
      />
    </>
  );
}
