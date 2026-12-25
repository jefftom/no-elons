"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Feather } from "lucide-react";

/** The phone's floating "new post" button. Pages that end in a form for writing don't get one: it would cover the send button. */
export function ComposeButton() {
  const pathname = usePathname() ?? "/";
  if (pathname === "/compose" || pathname.startsWith("/p/")) return null;
  return (
    <Link
      href="/compose"
      aria-label="New post"
      className="fixed bottom-[72px] right-4 z-40 grid size-14 place-items-center rounded-full bg-accent text-accent-ink shadow-card sm:hidden"
    >
      <Feather size={24} />
    </Link>
  );
}
