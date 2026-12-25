"use client";

import Link from "next/link";
import { useSeen } from "./seen";

type Props = {
  person: { id: string; username: string; displayName: string };
  /** The newest thing they have up. */
  newest: string;
  href: string;
  own?: boolean;
  /** Their picture. */
  children: React.ReactNode;
  /** Shown under it, as part of the same link. */
  label?: string;
};

/** Someone's picture with a ring around it: in colour if they have something in Today that you haven't seen. */
export function TodayRing({ person, newest, href, own = false, children, label }: Props) {
  const seen = useSeen();
  const isNew = !!seen && !(seen[person.id] >= newest);
  return (
    <Link href={href} className="group flex w-full flex-col items-center" aria-label={own ? "Your Today" : `${person.displayName} in Today${isNew ? ", new" : ""}`}>
      <span className={`rounded-full p-[3px] transition-colors ${isNew ? "bg-[linear-gradient(45deg,#ff9a3d,#e4312b_55%,#a3154f)]" : "bg-surface-3"}`}>
        <span className="block rounded-full bg-bg p-[2px]">{children}</span>
      </span>
      {label ? (
        <span className={`mt-1 w-full truncate text-center text-xs group-hover:underline ${isNew ? "font-semibold" : "text-muted"}`}>
          <bdi>{label}</bdi>
        </span>
      ) : null}
    </Link>
  );
}
