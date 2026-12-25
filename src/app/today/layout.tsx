import type { Metadata } from "next";

/** Outside the usual three columns: this fills the screen. */
export const metadata: Metadata = { title: "Today", robots: { index: false } };

export default function TodayLayout({ children }: { children: React.ReactNode }) {
  return children;
}
