"use client";

import { useTransition } from "react";
import { handOverClubAction, letBackInAction, removeFromClubAction, setClubModAction } from "@/app/actions/clubs";

export type PersonAction = "make_mod" | "stop_mod" | "hand_over" | "remove" | "let_back";

type Club = { id: string; name: string };
type Person = { id: string; username: string };

const BUTTONS: Record<PersonAction, { label: string; ask?: (c: Club, p: Person) => string; run: (c: Club, p: Person) => Promise<{ ok: boolean; error?: string }>; danger?: boolean }> = {
  make_mod: {
    label: "Make mod",
    ask: (c, p) => `Make @${p.username} a mod of ${c.name}? They'll be able to take posts out and remove members. This shows in the public log.`,
    run: (c, p) => setClubModAction(c.id, p.id, true),
  },
  stop_mod: { label: "Stop being mod", ask: (_, p) => `Make @${p.username} an ordinary member again? This shows in the public log.`, run: (c, p) => setClubModAction(c.id, p.id, false) },
  hand_over: {
    label: "Hand over",
    ask: (c, p) => `Make @${p.username} the owner of ${c.name}? You'll stay on as a mod, and only they can hand it back.`,
    run: (c, p) => handOverClubAction(c.id, p.id),
  },
  remove: {
    label: "Remove",
    ask: (c, p) => `Remove @${p.username} from ${c.name}? They can't rejoin until you let them back in. Their posts stay unless you take them out too.`,
    run: (c, p) => removeFromClubAction(c.id, p.id),
    danger: true,
  },
  let_back: { label: "Let back in", run: (c, p) => letBackInAction(c.id, p.id) },
};

export function PersonButtons({ club, person, actions }: { club: Club; person: Person; actions: PersonAction[] }) {
  const [pending, startTransition] = useTransition();
  if (!actions.length) return null;
  return (
    <div className="flex shrink-0 flex-wrap justify-end gap-2">
      {actions.map((a) => {
        const { label, ask, run, danger } = BUTTONS[a];
        return (
          <button
            key={a}
            type="button"
            disabled={pending}
            aria-label={`${label}: @${person.username}`}
            className={`btn-outline px-3 py-1.5 text-sm ${danger ? "text-danger" : ""}`}
            onClick={() => {
              if (ask && !window.confirm(ask(club, person))) return;
              startTransition(async () => {
                const res = await run(club, person);
                if (!res.ok && res.error) alert(res.error);
              });
            }}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}
