<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# NoElons — notes for agents and contributors

Start with `docs/ARCHITECTURE.md` (system design) and `docs/PRODUCT.md` (what we're building and why).

## Layering (keep it this way)

- `src/app` → `src/app/actions` → `src/server/services` → `src/server/db`.
- **Services never import `next/*`** or `src/server/auth/viewer.ts`; they take a `viewerId` argument. That's what lets
  the seed script, tests, and future API/workers reuse them.
- Every feed = a skeleton query (ordered ids) + `hydration.ts` (rendering data + visibility). Don't hand-roll post
  loading in a page; add a skeleton function in `services/feeds.ts`.
- A new feed also needs a name in `lib/feed-source.ts` and a case in `loadFeed`/`loadGrid`, or it can't scroll past page
  one. That case must repeat the page's permission checks: `/api/feed` is public. See "Scrolling" in the architecture doc.
- Mutations go through Server Actions in `src/app/actions/*` which: authenticate, rate-limit, call one service,
  `refresh()`. Return `ActionResult` via `guarded()` so `AppError` messages reach the UI.
- Never `fetch()` an address a member supplied. Use `safeFetch` in `src/server/safe-fetch.ts`, which keeps requests off
  our own network.
- Never call `storage.delete` from a service that lets go of a file. `eraseLater(tx, keys)` in the transaction, then `eraseNow(keys)`
  (`src/server/erasure.ts`), so it's still erased if storage is down. Files are only ever shown through `/media`.
- A video is a `post_media` row whose `storage_key` is its cover. Anything that shows `post.media` has to look at `media.video`, and
  anything about photos has to leave out `posts.has_video`. ffmpeg only ever runs through `src/server/video/convert.ts`.
- What someone has watched in Watch, or looked at in Today, stays in their browser. Never send it to us.
- User text is rendered via `PostBody` (tokenizer → React nodes). Never `dangerouslySetInnerHTML`.

## Product rules that are also code rules

- Feeds are reverse-chronological by UUIDv7 id. Don't add ranking.
- What members choose for their own Home lives in `lib/feed-settings.ts`. Settings decide which posts get in, never their
  order. A new one needs a sentence in `describeFeed`, so the rules people read stay complete.
- Posts in a club stay with it. A feed made of people needs `notInClub()` (`services/feeds.ts`), and a feed of a club must leave
  out what its mods took out (`taken_out_at`). See "Clubs" in the architecture doc.
- An event is a club post with a row in `events`. Who's going is only for the club's members (`eventGuestList`). Anything that
  parts someone from a club or a person must take them off the events too (`services/event-rows.ts`).
- What's in Today (`services/today.ts`) isn't a post and must never turn up where posts do. Read it with `up()` or `shownTo()`, so
  nothing outlives its 24 hours, and don't record who looked at what. See "Today" in the architecture doc.
- Moderation actions must write to `moderation_actions` (the public log). That includes what club mods do in their own clubs.
- Rule codes in `src/lib/rules.ts` are stable ids — append, never renumber or rename.
- Likes and bookmarks are private to their owner.

## Commands

- `npm run dev`, `npm run typecheck`, `npm test` (needs Postgres; see README), `npm run build`
- Schema change: edit `src/server/db/schema.ts` → `npm run db:generate` → commit the SQL in `drizzle/`.
- `npm run db:reset` re-creates the dev database with seed data.
