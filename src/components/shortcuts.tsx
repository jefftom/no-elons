"use client";

/**
 * Keyboard shortcuts, for the people who had old Twitter in their fingers.
 *
 * They drive the page by focusing posts and pressing the same buttons a mouse
 * would, so there's no second code path for liking or replying, and screen
 * readers follow along. Single-key shortcuts can trip up speech input, so they
 * can be switched off (WCAG 2.1.4).
 */
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";

const OFF_KEY = "noelons:shortcuts-off";
const OPEN_EVENT = "noelons:open-shortcuts";
const CHORD_MS = 1200;

export const shortcutsOff = () => {
  try {
    return localStorage.getItem(OFF_KEY) === "1";
  } catch {
    return false;
  }
};

const HELP: Array<{ title: string; keys: Array<[string[], string]> }> = [
  {
    title: "Reading",
    keys: [
      [["j"], "Next post"],
      [["k"], "Previous post"],
      [["Enter"], "Open post"],
      [["."], "Load new posts"],
      [["/"], "Search"],
    ],
  },
  {
    title: "This post",
    keys: [
      [["l"], "Like"],
      [["r"], "Reply"],
      [["t"], "Repost or quote"],
      [["b"], "Bookmark"],
      [["v"], "View photos, or play a video"],
    ],
  },
  {
    title: "Getting around",
    keys: [
      [["n"], "New post"],
      [["g", "h"], "Home"],
      [["g", "e"], "Everyone"],
      [["g", "c"], "Clubs"],
      [["g", "p"], "Photos"],
      [["g", "w"], "Watch"],
      [["g", "n"], "Notifications"],
      [["g", "b"], "Bookmarks"],
      [["?"], "This list"],
    ],
  },
];

const GO: Record<string, string> = { h: "/", e: "/everyone", c: "/clubs", p: "/photos", w: "/watch", n: "/notifications", b: "/bookmarks" };

const rows = () => [...document.querySelectorAll<HTMLElement>("main .post-row")];
const focusedRow = () => document.activeElement?.closest<HTMLElement>(".post-row") ?? null;

function step(by: 1 | -1) {
  const all = rows();
  if (!all.length) return;
  const at = all.indexOf(focusedRow()!);
  // Nothing focused yet: start with the first post that's actually on screen.
  const next = at === -1 ? all.find((el) => el.getBoundingClientRect().bottom > 120) : all[at + by];
  if (!next) return;
  next.focus({ preventScroll: true });
  next.scrollIntoView({ block: "start" });
}

function press(selector: string): HTMLElement | null {
  const el = focusedRow()?.querySelector<HTMLElement>(selector) ?? null;
  el?.click();
  return el;
}

function isTyping(target: EventTarget | null) {
  return target instanceof HTMLElement && (target.isContentEditable || !!target.closest("input, textarea, select"));
}

export function Shortcuts() {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [off, setOff] = useState(false);

  useEffect(() => {
    let g = 0;
    const open = () => {
      setOff(shortcutsOff());
      dialog.current?.showModal();
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTyping(e.target) || document.querySelector("dialog[open]") || shortcutsOff()) return;

      if (Date.now() - g < CHORD_MS && GO[e.key]) {
        g = 0;
        e.preventDefault();
        router.push(GO[e.key]);
        return;
      }
      g = 0;

      switch (e.key) {
        case "g":
          g = Date.now();
          return;
        case "j":
          step(1);
          break;
        case "k":
          step(-1);
          break;
        case "Enter": {
          // Only when the post itself has focus: Enter on a link or button is that control's own.
          const row = document.activeElement;
          if (!(row instanceof HTMLElement) || !row.matches(".post-row")) return;
          router.push(`/p/${row.dataset.post}`);
          break;
        }
        case "l":
          press("[data-action=like]");
          break;
        case "b":
          press("[data-action=bookmark]");
          break;
        case "r":
          press("[data-action=reply]");
          break;
        case "v":
          press("[data-photo], [data-video]");
          break;
        case "t": {
          const button = press("[data-action=repost]");
          // The menu renders on the next frame; land on its first item.
          requestAnimationFrame(() => button?.parentElement?.querySelector<HTMLElement>("[data-menu] button")?.focus());
          break;
        }
        case "n":
          router.push("/compose");
          break;
        case ".":
          document.querySelector<HTMLElement>("[data-action=new-posts]")?.click();
          break;
        case "/": {
          const box = [...document.querySelectorAll<HTMLInputElement>("form[role=search] input")].find((i) => i.offsetParent);
          if (box) box.select();
          else router.push("/search");
          break;
        }
        case "?":
          open();
          break;
        default:
          return;
      }
      e.preventDefault();
    };

    document.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_EVENT, open);
    return () => {
      document.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN_EVENT, open);
    };
  }, [router]);

  return (
    <dialog
      ref={dialog}
      aria-labelledby="shortcuts-title"
      className="m-auto w-[min(92vw,680px)] rounded-3xl border border-line bg-surface p-6 text-ink shadow-card backdrop:bg-black/50"
      onClick={(e) => e.target === e.currentTarget && dialog.current?.close()}
    >
      <div className="mb-4 flex items-center justify-between">
        <h2 id="shortcuts-title" className="font-display text-2xl font-extrabold tracking-tight">
          Keyboard shortcuts
        </h2>
        <button type="button" onClick={() => dialog.current?.close()} className="-m-2 rounded-full p-2 text-muted hover:bg-surface-2" aria-label="Close">
          <X size={20} />
        </button>
      </div>
      <div className={`grid gap-x-8 gap-y-5 sm:grid-cols-3 ${off ? "opacity-40" : ""}`}>
        {HELP.map((group) => (
          <section key={group.title}>
            <h3 className="mb-2 text-sm font-bold text-muted">{group.title}</h3>
            <dl className="space-y-2 text-[15px]">
              {group.keys.map(([keys, what]) => (
                <div key={what} className="flex items-center justify-between gap-3">
                  <dt>{what}</dt>
                  <dd className="flex shrink-0 gap-1">
                    {keys.map((k) => (
                      <kbd key={k} className="grid h-6 min-w-6 place-items-center rounded-md border border-line bg-surface-2 px-1.5 font-sans text-xs font-bold">
                        {k}
                      </kbd>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
      <label className="mt-6 flex items-center gap-3 border-t border-line pt-4 text-[15px]">
        <input
          type="checkbox"
          checked={!off}
          onChange={(e) => {
            setOff(!e.target.checked);
            try {
              if (e.target.checked) localStorage.removeItem(OFF_KEY);
              else localStorage.setItem(OFF_KEY, "1");
            } catch {
              /* storage blocked: the choice lasts until you close this */
            }
          }}
          className="size-5 accent-[var(--accent)]"
        />
        Use keyboard shortcuts in this browser
      </label>
    </dialog>
  );
}

/** Opens the list with a click, which is also the way back in after switching shortcuts off. */
export function ShortcutsButton({ className = "" }: { className?: string }) {
  return (
    <button type="button" onClick={() => window.dispatchEvent(new Event(OPEN_EVENT))} className={className}>
      Keyboard shortcuts
    </button>
  );
}
