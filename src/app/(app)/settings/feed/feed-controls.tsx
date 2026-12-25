"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { Plus, RotateCcw, X } from "lucide-react";
import { followTopicAction, resetFeedAction, saveFeedAction, setAmountAction } from "@/app/actions/feed";
import { Avatar } from "@/components/avatar";
import { ClubInHome } from "@/components/club-buttons";
import { FormMessage } from "@/components/submit-button";
import { AMOUNT_LABEL, AMOUNTS, describeFeed, isPlainFeed, KINDS, parseHiddenWords, type Amount, type FeedSettings } from "@/lib/feed-settings";
import type { UserSummary } from "@/server/views";

type Switch = "today" | "reposts" | "replies" | (typeof KINDS)[number];

const SWITCHES: { title: string; items: { key: Switch; label: string; hint: string }[] }[] = [
  {
    title: "From people you follow",
    items: [
      { key: "today", label: "Today", hint: "A row at the top for photos and words that are gone after 24 hours." },
      { key: "reposts", label: "Reposts", hint: "Posts they share from someone else." },
      { key: "replies", label: "Replies", hint: "Only ever their replies to you or to people you follow." },
    ],
  },
  {
    title: "Kinds of post",
    items: [
      { key: "text", label: "Text", hint: "Words, with no photo, video or link." },
      { key: "photos", label: "Photos", hint: "Anything with a photo in it." },
      { key: "videos", label: "Videos", hint: "Up to a minute long. They only play when you press play." },
      { key: "links", label: "Links", hint: "Posts that point somewhere else." },
    ],
  },
];

function Section({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <section className="border-b border-line px-4 py-6">
      <h2 className="font-display text-xl font-extrabold tracking-tight">{title}</h2>
      {description ? <p className="mt-1 text-sm text-muted">{description}</p> : null}
      <div className="mt-4">{children}</div>
    </section>
  );
}

type Result = { ok: boolean; error?: string };

type Props = {
  settings: FeedSettings;
  people: (UserSummary & { amount: Amount })[];
  clubs: { id: string; handle: string; name: string; inHome: boolean }[];
  suggestions: string[];
};

export function FeedControls({ settings, people, clubs, suggestions }: Props) {
  const saved = { ...settings, hiddenWords: settings.hiddenWords.join("\n") };
  const [switches, setSwitches] = useState<Record<Switch, boolean>>(settings);
  const [words, setWords] = useState(saved.hiddenWords);
  const [topic, setTopic] = useState("");
  const [result, setResult] = useState<{ at: "topics" | "rules" | "people" } & Result>();
  const [pending, startTransition] = useTransition();

  // The rules as they'd be if you saved now, so you can see what a switch does before you commit to it.
  const draft: FeedSettings = { ...settings, ...pick(switches), hiddenWords: parseHiddenWords(words) };
  const changed = SWITCHES.some((g) => g.items.some((i) => switches[i.key] !== settings[i.key])) || draft.hiddenWords.join("\n") !== saved.hiddenWords;
  const clubNames = clubs.filter((c) => c.inHome).map((c) => c.name);
  const plain = isPlainFeed(settings, people, clubNames);

  function run(at: "topics" | "rules" | "people", action: () => Promise<Result>, done?: () => void) {
    setResult(undefined);
    startTransition(async () => {
      const res = await action();
      setResult({ at, ...res });
      if (res.ok) done?.();
    });
  }
  const message = (at: "topics" | "rules" | "people") => (result?.at === at ? <FormMessage state={result} /> : null);

  function addTopic(tag: string) {
    if (tag.trim()) run("topics", () => followTopicAction(tag, true), () => setTopic(""));
  }

  return (
    <>
      <section className="border-b border-line p-4" aria-labelledby="rules-now">
        <div className="rounded-2xl bg-accent-soft p-4">
          <h2 id="rules-now" className="font-display text-lg font-extrabold">
            {changed ? "What Home will be" : "What’s in your Home"}
          </h2>
          <ul className="mt-2 flex list-disc flex-col gap-1 pl-5 text-[15px]" aria-live="polite">
            {describeFeed(draft, people, clubNames).map((line) => (
              <li key={line} className="break-words">
                {line}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-sm text-muted">These are all the rules there are. Your own posts always show, and only you can see any of this.</p>
        </div>
      </section>

      <Section title="Topics" description="Follow a hashtag and posts with it join Home, even from people you don’t follow. Each one says which topic brought it.">
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            addTopic(topic);
          }}
        >
          <input value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="#birding" aria-label="Topic to follow" dir="auto" maxLength={65} autoCapitalize="none" className="input min-w-0 flex-1" />
          <button type="submit" disabled={pending || !topic.trim()} className="btn-primary shrink-0">
            Follow
          </button>
        </form>
        {settings.topics.length ? (
          <ul className="mt-3 flex flex-wrap gap-2">
            {settings.topics.map((tag) => (
              <li key={tag} className="flex max-w-full items-center rounded-full bg-surface-2 text-sm font-semibold">
                <Link href={`/tags/${encodeURIComponent(tag)}`} className="truncate py-1.5 pl-3 hover:underline">
                  #{tag}
                </Link>
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => run("topics", () => followTopicAction(tag, false))}
                  aria-label={`Unfollow #${tag}`}
                  className="shrink-0 rounded-full p-2 text-muted hover:text-danger"
                >
                  <X size={15} />
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        {suggestions.length ? (
          <div className="mt-4">
            <p className="text-sm text-muted">Popular here:</p>
            <ul className="mt-2 flex flex-wrap gap-2">
              {suggestions.map((tag) => (
                <li key={tag} className="max-w-full">
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => addTopic(tag)}
                    aria-label={`Follow #${tag}`}
                    className="flex max-w-full items-center gap-1 rounded-full border border-line px-3 py-1.5 text-sm font-semibold hover:bg-surface-2"
                  >
                    <Plus size={14} className="shrink-0" /> <span className="truncate">#{tag}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <div className="mt-3 empty:hidden">{message("topics")}</div>
      </Section>

      <Section title="Clubs" description={clubs.length ? "Choose which of your clubs post into Home. The rest are still there when you visit them." : "Join a club and you can have its posts in Home too."}>
        {clubs.length ? (
          <ul className="flex flex-col gap-4">
            {clubs.map((c) => (
              <li key={c.id}>
                <ClubInHome
                  club={c}
                  inHome={c.inHome}
                  label={
                    <Link href={`/clubs/${c.handle}`} dir="auto" className="block truncate font-semibold hover:underline">
                      {c.name}
                    </Link>
                  }
                />
              </li>
            ))}
          </ul>
        ) : (
          <Link href="/clubs" className="btn-outline">
            Find a club
          </Link>
        )}
      </Section>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          run("rules", () => saveFeedAction({ ...pick(switches), hiddenWords: words }));
        }}
      >
        <Section title="What to show">
          <div className="flex flex-col gap-6">
            {SWITCHES.map((group) => (
              <fieldset key={group.title}>
                <legend className="text-sm font-bold text-muted">{group.title}</legend>
                {group.items.map((item) => (
                  <label key={item.key} className="flex cursor-pointer items-start justify-between gap-4 py-2 text-[15px]">
                    <span>
                      <span className="font-semibold">{item.label}</span>
                      <span className="mt-0.5 block text-sm text-muted">{item.hint}</span>
                    </span>
                    <input
                      type="checkbox"
                      checked={switches[item.key]}
                      onChange={(e) => setSwitches({ ...switches, [item.key]: e.target.checked })}
                      className="mt-1 size-5 shrink-0 accent-[var(--accent)]"
                    />
                  </label>
                ))}
              </fieldset>
            ))}
          </div>
        </Section>
        <Section title="Hidden words" description="Posts that mention any of these stay out of Home, and out of Following in Watch. One word or phrase per line. They still show up in search and on people’s profiles.">
          <textarea value={words} onChange={(e) => setWords(e.target.value)} rows={4} dir="auto" placeholder={"spoilers\nseason finale"} aria-label="Hidden words" className="input resize-y" />
        </Section>
        <div className="sticky bottom-[calc(57px+env(safe-area-inset-bottom))] z-10 border-b border-line bg-bg/90 px-4 py-3 backdrop-blur-xl sm:bottom-0">
          <div className="empty:hidden [&>*]:mb-3">{message("rules")}</div>
          <div className="flex items-center gap-3">
            <button type="submit" disabled={pending || !changed} className="btn-primary">
              Save
            </button>
            <span role="status" className="text-sm font-semibold">
              {changed ? <span className="text-muted">Not saved yet</span> : result?.at === "rules" && result.ok ? <span className="text-repost">Saved ✓</span> : null}
            </span>
          </div>
        </div>
      </form>

      <Section
        title="People you see less of"
        description={people.length ? "They aren’t told." : "Nobody right now. To see less of someone you follow, open the ⋯ menu on their profile. They won’t be told."}
      >
        {people.length ? (
          <ul className="flex flex-col gap-3">
            {people.map((p) => (
              <li key={p.id} className="flex items-center gap-3">
                <Avatar user={p} size={40} />
                <Link href={`/@${p.username}`} className="min-w-0 flex-1 leading-tight hover:underline">
                  <span className="block truncate font-bold">{p.displayName}</span>
                  <span className="block truncate text-sm text-muted">@{p.username}</span>
                </Link>
                <select
                  value={p.amount}
                  disabled={pending}
                  onChange={(e) => {
                    const amount = e.target.value as Amount;
                    run("people", () => setAmountAction(p.id, amount));
                  }}
                  aria-label={`How much of @${p.username} to show`}
                  className="input w-auto shrink-0"
                >
                  {AMOUNTS.map((a) => (
                    <option key={a} value={a}>
                      {AMOUNT_LABEL[a]}
                    </option>
                  ))}
                </select>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="mt-3 empty:hidden">{message("people")}</div>
      </Section>

      {!plain ? (
        <Section title="Start over" description="Clears everything on this page. You keep following the same people, and stay in your clubs.">
          <button
            type="button"
            disabled={pending}
            className="btn-outline"
            onClick={() => {
              if (!window.confirm("Go back to the plain Home? This clears your topics, hidden words and every choice on this page, and keeps your clubs’ posts out of Home.")) return;
              run("rules", resetFeedAction, () => {
                setSwitches({ today: true, reposts: true, replies: true, text: true, photos: true, videos: true, links: true });
                setWords("");
              });
            }}
          >
            <RotateCcw size={16} /> Back to the plain Home
          </button>
        </Section>
      ) : null}
    </>
  );
}

function pick({ today, reposts, replies, text, photos, videos, links }: Record<Switch, boolean>) {
  return { today, reposts, replies, text, photos, videos, links };
}
