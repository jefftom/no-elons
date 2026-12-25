import type { Metadata } from "next";

/** Outside the usual three columns: this fills the screen. */
export const metadata: Metadata = { title: "Watch", robots: { index: false } };

export default function WatchLayout({ children }: { children: React.ReactNode }) {
  return children;
}
