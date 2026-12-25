import Link from "next/link";
import { Plus } from "lucide-react";
import type { TodayPerson } from "@/server/views";
import { Avatar } from "../avatar";
import type { ViewerInfo } from "../types";
import { TodayRing } from "./ring";

const SIZE = 56;

/** The row at the top of Home: you, then everyone you follow who has something in Today, newest first. */
export function TodayRow({ viewer, people }: { viewer: ViewerInfo; people: TodayPerson[] }) {
  const mine = people.find((p) => p.person.id === viewer.id);
  const others = people.filter((p) => p !== mine);
  return (
    <section aria-label="Today" className="flex items-center border-b border-line">
      <ul className="scroll-thin flex min-w-0 gap-1 overflow-x-auto px-2 pt-3 pb-2.5">
        <li className="relative w-[76px] shrink-0">
          {mine ? (
            <>
              <TodayRing own person={viewer} newest={mine.items.at(-1)!.id} href={`/today/${viewer.username}`} label="Your Today">
                <Avatar user={viewer} size={SIZE} />
              </TodayRing>
              <Link
                href="/compose/today"
                aria-label="Add to Today"
                title="Add to Today"
                className="absolute right-0.5 top-9 grid size-7 place-items-center rounded-full border-2 border-bg bg-accent text-accent-ink hover:bg-accent-hover"
              >
                <Plus size={16} strokeWidth={3} />
              </Link>
            </>
          ) : (
            <Link href="/compose/today" className="group flex flex-col items-center">
              <span className="relative rounded-full border-[3px] border-transparent p-[2px]">
                <Avatar user={viewer} size={SIZE} />
                <span className="absolute -bottom-0.5 -right-0.5 grid size-6 place-items-center rounded-full border-2 border-bg bg-accent text-accent-ink group-hover:bg-accent-hover">
                  <Plus size={14} strokeWidth={3} />
                </span>
              </span>
              <span className="mt-1 text-center text-xs font-semibold group-hover:underline">
                Add yours<span className="sr-only"> to Today</span>
              </span>
            </Link>
          )}
        </li>
        {others.map(({ person, items }) => (
          <li key={person.id} className="w-[76px] shrink-0">
            <TodayRing person={person} newest={items.at(-1)!.id} href={`/today?from=${person.username}`} label={person.displayName}>
              <Avatar user={person} size={SIZE} />
            </TodayRing>
          </li>
        ))}
      </ul>
      {!others.length ? (
        <p className="min-w-0 flex-1 pr-4 text-sm text-muted">Photos and words from people you follow show up here, and are gone after 24 hours. Nobody’s told who looked.</p>
      ) : null}
    </section>
  );
}
