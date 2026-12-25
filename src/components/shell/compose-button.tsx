"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Feather } from "lucide-react";

/** The phone's floating "new post" button. In a club, it posts there. Pages with buttons down the right-hand side don't get one: it would cover them. */
export function ComposeButton() {
  const pathname = usePathname() ?? "/";
  const [, club, page] = /^\/clubs\/([a-z0-9_]+)(\/.*)?$/.exec(pathname) ?? [];
  if (pathname.startsWith("/compose") || pathname.startsWith("/p/") || pathname === "/clubs/new" || page === "/edit" || page === "/events/new" || page === "/people") return null;
  return (
    <Link
      href={club ? `/compose?club=${club}` : "/compose"}
      aria-label="New post"
      className="fixed bottom-[72px] right-4 z-40 grid size-14 place-items-center rounded-full bg-accent text-accent-ink shadow-card sm:hidden"
    >
      <Feather size={24} />
    </Link>
  );
}
