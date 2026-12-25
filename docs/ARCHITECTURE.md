# NoElons architecture

> How NoElons works today, why it's built this way, and how it grows: from one box to millions of people, and from one
> server to a federated network.

The product promises in the [Charter](../src/lib/rules.ts) are the strongest architectural constraints. They include a
chronological timeline, no paid reach, a public moderation log, and data portability. Many of the decisions below exist
to make those promises cheap to keep and hard to quietly break.

---

## 1. Principles

| Principle | What it means in the code |
| --- | --- |
| **Boring, then clever** | One Postgres, one app process. Every "web-scale" piece (Redis timelines, queues, search cluster) has a documented insertion point but isn't built until a metric demands it. |
| **Chronological is a feature, not a fallback** | Feeds are keyset queries ordered by time-sortable ids. No ranking service exists that could be "tuned" behind members' backs. |
| **Read path ≠ write path** | Writes do the work (counters, indexes, notifications, image processing) so reads are index scans plus batched hydration. |
| **Framework at the edges** | `src/server/services` is plain TypeScript that knows nothing about Next.js. The same code backs pages, server actions, the seed script, the tests, and (later) a public API, workers, and ActivityPub. |
| **Receipts by default** | Edits keep revisions. Moderation writes to a public log. Deletes leave tombstones. |
| **Your data leaves with you** | Export, RSS, and stable URIs are first-class, which also makes federation a natural next step. |

---

## 2. System overview

```mermaid
flowchart LR
  subgraph Client
    B[Browser / PWA]
  end

  subgraph App["Next.js app (Node)"]
    RSC["React Server Components: pages and layouts"]
    SA["Server Actions: mutations"]
    RH["Route handlers: media, rss, export, api"]
    SVC[["Service layer: src/server/services"]]
    RSC --> SVC
    SA --> SVC
    RH --> SVC
  end

  subgraph Data
    PG[("PostgreSQL 16: source of truth")]
    BLOB[("Members' files: a private bucket, or a folder")]
  end

  B -- "HTML / RSC stream" --> RSC
  B -- "POST form / action" --> SA
  B -- "GET images" --> RH
  SVC --> PG
  SVC --> BLOB
  CDN[["CDN, later"]] -. "copies from /media" .-> RH
  B -. prod .-> CDN
```

**Today** this is a *modular monolith*: one deployable plus Postgres plus a directory (or bucket) of images. That's
enough for the first tens of thousands of active members on a single modest machine, and it keeps the whole system
understandable by one person. That matters for a project whose pitch is that nobody can quietly change how it works.

### Code layout

```
src/
  app/                     ← Next.js: routing, pages, layouts, server actions (thin)
    (app)/                 ← the three-column app shell + every in-app page
    (auth)/                ← login / signup / forgot / reset / confirm
    actions/               ← "use server" entry points: auth, rate-limit, validate, call a service, refresh
    media/[...key]/        ← the only way to a member's file: checks it may be seen, then hands it over
  components/              ← UI. Server components by default; client islands for interactivity
  server/
    db/                    ← Drizzle schema + client (one pool per process)
    auth/                  ← password hashing, DB sessions, request-scoped viewer
    services/              ← THE DOMAIN: posts, feeds, hydration, relationships, notifications, moderation, lists, export…
    storage/               ← BlobStorage: a private bucket (S3) or a folder
    email/                 ← sendEmail: SMTP, or the terminal in development. Plain-text messages
    media.ts               ← image pipeline (sharp)
    erasure.ts             ← deleting files, and trying again until it works
    views.ts               ← view models (PostView, UserSummary, …) — the contract between services and UI
  lib/                     ← pure, shared logic: ids, text tokenizer, validation, limits, rules, time
drizzle/                   ← generated SQL migrations (committed)
scripts/                   ← migrate, seed (with a generative-art kit), reset, promote
tests/                     ← vitest: unit tests + service integration tests against real Postgres
```

**Dependency rule:** `app → actions → services → db`. Components may import `services` only from server components.
`lib/` imports nothing app-specific. Services never import `next/*` (the one exception, `auth/viewer.ts`, is the glue
that reads cookies and is never imported by a service).

---

## 3. Request lifecycles

### Read path (e.g. the Home timeline)

```mermaid
sequenceDiagram
  participant B as Browser
  participant P as page.tsx (RSC)
  participant F as feeds.homeFeed
  participant H as hydration
  participant DB as Postgres

  B->>P: GET /
  P->>P: getViewer() — session cookie → sha256 → sessions ⨝ users (memoised per request)
  P->>F: homeFeed(viewerId, cursor)
  F->>DB: hidden author ids (blocks ∪ blocked-by ∪ mutes)
  F->>DB: SKELETON: ids of live posts by me or followees, older than cursor, ORDER BY id DESC LIMIT n+1
  F->>H: assembleFeed(rows)
  H->>DB: posts ⨝ authors WHERE id IN (…)
  par batched, constant number of queries
    H->>DB: media for ids
    H->>DB: quoted posts (1 level)
    H->>DB: viewer's likes / reposts / bookmarks for ids
  end
  H-->>P: FeedItem[] (dedup reposts, drop hidden/removed)
  P-->>B: streamed HTML + RSC payload
```

Every list in the product goes through this shape: Home, Everyone, Photos, profiles, hashtags, search, lists, bookmarks,
likes, thread replies, and notifications. A feed is a skeleton query (which ids, in what order), then hydration (what
they look like to this viewer). See §6.

### Scrolling (page two onwards)

Page one is always server-rendered. Later pages come from `GET /api/feed?feed=…&cursor=…`, a route handler rather than
a Server Action because it only reads, and because Next dispatches Server Actions one at a time.

- **A feed has a name.** `lib/feed-source.ts` defines every feed as data (`{ feed: "tag", tag: "sketchday" }`) and
  parses it strictly from a query string. `feeds.loadFeed` / `loadGrid` turn that name into the right skeleton and
  **repeat every permission check the page makes** (signed in, blocked, suspended, private list), because anyone can
  call the endpoint. Responses are `private, no-store`.
- **The server owns the head, the browser owns the tail.** `refresh()` after an action re-renders page one only.
  `lib/feed-merge.ts` stitches the fresh head onto the pages already loaded without losing or repeating a post. It's a
  set of pure functions with their own tests.
- **Back keeps your place.** Loaded pages are held in memory per history entry (keyed by the router's `bfcacheId`), so
  Back returns to the post you left, and a fresh visit starts at the top.
- **Likes, reposts, and bookmarks** go through one small per-tab store (`lib/toggle-store.ts`), so the feed, the photo
  viewer, and a page restored by Back always agree. A failed action rolls back.
- **New posts** are polled from `/api/feed/new?since=…` every 45 seconds while the tab is visible. It runs the real feed
  rather than a `COUNT`, so the pill never promises a post that hydration would drop. The timeline never moves until
  you press the pill. The upgrade path is the SSE service in §9.
- **"You're all caught up"** is worked out in the browser. How far you've read stays in `localStorage` and is never sent
  to the server.

### Write path (e.g. posting with photos)

```mermaid
sequenceDiagram
  participant B as Browser (Composer)
  participant A as createPostAction
  participant S as posts.createPost
  participant M as media pipeline
  participant DB as Postgres

  B->>A: multipart FormData (body, CW, up to 4 files + alt text)
  A->>A: getViewer · rate limit (60 posts / 15 min)
  A->>S: createPost(authorId, input)
  S->>S: zod: normalise + length in graphemes
  S->>DB: load reply parent / quoted post, check blocks
  S->>M: decode → auto-rotate → STRIP METADATA → resize → WebP + square thumb + dominant colour
  M-->>S: storage keys
  S->>DB: BEGIN
  S->>DB: insert post (UUIDv7) + media rows
  S->>DB: index hashtags + mentions
  S->>DB: bump counters (author.post_count, parent.reply_count, quoted.quote_count)
  S->>DB: notifications for reply, quote, mention (respecting the recipient's blocks and mutes)
  S->>DB: COMMIT (on failure: delete the blobs we just wrote)
  A->>B: ok + postId, then refresh() re-renders the current route
```

Interactions such as like, repost, and bookmark use the same shape. They are optimistic in the UI and transactional on
the server. Inserts are idempotent (`ON CONFLICT DO NOTHING … RETURNING`), and counters only move when a row actually
changed.

---

## 4. Data model

```mermaid
erDiagram
  users ||--o{ posts : writes
  users ||--o{ sessions : has
  users ||--o{ email_tokens : "was emailed"
  users ||--o{ invites : makes
  invites |o--o{ users : "joined with"
  users ||--o{ follows : "follower / followee"
  users ||--o{ blocks : ""
  users ||--o{ mutes : ""
  users ||--o{ likes : ""
  users ||--o{ bookmarks : ""
  users ||--o{ notifications : receives
  users ||--o{ lists : owns
  lists ||--o{ list_members : has
  users }o--o{ clubs : "club_members / club_bans"
  clubs |o--o{ posts : "posted in"
  posts ||--o| events : "is an event"
  users }o--o{ events : "event_guests"
  users ||--o{ today_posts : "shares for a day"
  users }o--o{ today_posts : "today_likes"
  posts ||--o{ post_media : has
  posts ||--o{ post_revisions : "edit history"
  posts ||--o{ post_hashtags : indexes
  posts ||--o{ mentions : indexes
  posts ||--o{ likes : ""
  posts |o--o{ posts : "reply_to / quote_of / repost_of"
  link_previews |o--o{ posts : "card for the first link"
  users ||--o{ reports : "files / is subject of"
  users ||--o{ moderation_actions : "subject of"
```

Conventions:

- **UUIDv7 everywhere** ([ADR 3](adr/0003-uuidv7-keyset-pagination.md)). Ids are generated in the app and sort by
  creation time, so every list paginates with `WHERE id < :cursor ORDER BY id DESC LIMIT n` and never uses `OFFSET`.
  Cursors are just the last id and are validated as UUIDs before they reach SQL. The same trick covers likes, bookmarks,
  follows, and notifications: each edge row gets its own v7 id, so "your likes, newest first" is also a keyset scan.
- **A repost is a post row** with `repost_of_id` and no body, the way Twitter modelled retweets. That makes "posts and
  reposts by people I follow, newest first" a *single* index scan. A partial unique index enforces one repost per
  person per post.
- **Denormalised counters** (`like_count`, `follower_count`, …) are updated in the same transaction as the edge row
  that changes them. `greatest(x - 1, 0)` guards against drift. A nightly reconciliation job is on the roadmap.
- **`reply_to_author_id` is denormalised** so the home timeline can apply the old-Twitter rule (show a reply only if
  you follow the person being replied to) without a join.
- **Soft delete with scrubbing.** Deleting a post sets `deleted_at` and blanks the body, CW, media, revisions, hashtags,
  mentions, and notifications. The row stays as a tombstone so replies keep their context. Moderator removal
  (`removed_at` + `removal_rule`) is separate and reversible, because appeals exist.
- **Lower-cased identity.** Usernames and emails are stored lower-case, which a `CHECK` constraint enforces.
  Display names carry the styling.
- **Search** uses a generated `tsvector` column (`simple` config, so it's language-agnostic) with a GIN index. People
  search uses `pg_trgm` GIN indexes on username and display name.

### Indexes that matter

| Query | Index |
| --- | --- |
| Profile and home skeletons | `posts (author_id, id DESC)` |
| Everyone (public timeline) | partial `posts (id DESC) WHERE live` |
| Photos grid | partial `posts (id DESC) WHERE media_count > 0 AND repost_of_id IS NULL AND live` |
| Watch | partial `posts (id DESC) WHERE has_video AND repost_of_id IS NULL AND live` |
| Thread replies | `posts (reply_to_id, id)` |
| A club's timeline, and clubs in Home | partial `posts (club_id, id DESC) WHERE it's a post, not a reply, and not taken out` |
| A club's events, coming up and over | `events (club_id, over_at)` |
| What's in Today, by person | `today_posts (author_id, id DESC)` |
| Erasing what has expired | `today_posts (expires_at)` |
| Hashtag pages | `post_hashtags (tag, post_id DESC)` |
| Trends (24h window) | `post_hashtags (created_at)` |
| "Do I follow X?" (home + fan-out) | unique `follows (follower_id, followee_id)` |
| Unread badge | partial `notifications (recipient_id) WHERE read_at IS NULL` |

The home timeline query plans as an index scan over `posts_live_idx`, probing a memoised index-only lookup into
`follows_pair_uq`. On the seed data it executes in about 0.25 ms.

---

## 5. Timelines: today and at scale

**Today: fan-out-on-read.** `homeFeed` asks Postgres for the newest live posts whose author is you or someone you
follow. With the indexes above, this stays fast while follow counts and post volume are moderate. It's also trivially
correct: blocks, mutes, deletes, and moderator removals apply instantly because nothing is precomputed.

**When it stops being enough** (rule of thumb: p95 home-skeleton latency above 50 ms, or a few thousand timeline reads
per second), we move to the classic hybrid that Twitter converged on. The skeleton/hydration split (§6) means only the
skeleton step changes.

```mermaid
flowchart TB
  W["createPost commits"] --> Q[["job queue (pg-boss, later Kafka/NATS)"]]
  Q --> FO{"author has under 10k followers?"}
  FO -- "yes: fan-out-on-write" --> R[("Redis list per follower: capped list of ~800 post ids")]
  FO -- "no: celebrity account" --> X["skip: merged at read time"]
  RD["homeFeed skeleton"] --> R
  RD --> M["merge with recent posts of followed celebrity accounts (fan-out-on-read)"]
  M --> HY["hydration (unchanged)"]
```

- Write fan-out pushes post ids (not content) into followers' Redis lists, so a post edit or delete never touches
  timelines. Hydration reads the current truth and drops tombstones.
- Accounts with huge follower counts are excluded from fan-out and merged in at read time. This avoids the write
  amplification that hurt early Twitter.
- Blocks and mutes are applied at hydration time, as they are today, so they take effect instantly even with cached
  timelines.
- **Cold start:** if `timeline:{userId}` is missing (an inactive user, or Redis was flushed), fall back to today's
  fan-out-on-read query and backfill. Today's query never goes away.
- **Chronology is preserved.** The cache holds UUIDv7 ids, and merging sorted id lists keeps strict time order. No
  ranking step exists in the pipeline, by design.

### A Home each member controls

Members choose what goes into their own Home at `/settings/feed`. `lib/feed-settings.ts` defines the choices and puts them
into words (`describeFeed`), and `homeFeed` applies them. They decide **which** posts get in. The order is always newest
first.

| Choice | Where it's applied |
| --- | --- |
| Reposts, replies, and kinds of post (text, photos, videos, links) | The skeleton query. A repost counts as the kind of post it shares |
| How much of one person (`follows.amount`): everything, no reposts, or one post a day | The skeleton query. "One a day" is their first post of the UTC day, so what you see doesn't change as they post more |
| Topics (`topic_follows`): posts with a hashtag, from anyone, but not replies | A third, in the same way. It walks `post_hashtags` once per topic, newest first, and stops when it has enough |
| Clubs (`club_members.in_home`): what's posted in them, but not replies | A second skeleton query, merged by id. It walks each club's timeline, newest first, and stops when it has enough |
| Hidden words | After hydration, against everything the post shows: text, warning, photo descriptions, link card and quote. If that empties more than half a page, `homeFeed` reads further, up to five times |

- Your own posts always show, and nobody else can see your choices. They're in your data export.
- Every row carries `why` (a follow, a repost, a club or a topic), which the post's menu shows in a sentence.
- Measured on 300,000 posts and 300 follows: 7 ms for the plain Home, under 20 ms with any one kind of choice, and about
  40 ms when hidden words match nearly everything. It's 9 ms for someone in 100 clubs. The slowest case found is
  60 ms: a photos-only Home that includes a club with 60,000 posts and no photos.
- Indexes for "newest first" must be declared with `newest()` in `schema.ts`. Drizzle's own `.desc()` adds `NULLS LAST`,
  which can't serve `ORDER BY id DESC`. A test checks for it.

### Clubs

A club (`services/clubs.ts`) is a page, members, a timeline and its own mods. Like everything else here, it can be read by
anyone. Only members can post or reply in it.

- **A club post stays with its club.** `posts.club_id` says where it was posted, and a reply takes the club of the post it
  answers. Feeds made of people (followers' Homes, Everyone, Photos, lists) leave club posts out with `notInClub()`, so
  joining a club never floods the people who follow you. They're still on the author's profile and in search and hashtags,
  with the club's name on the card. Reposting one is how it travels.
- **Club mods decide what belongs in the club, not on NoElons.** Taking a post out sets `taken_out_at`: it leaves the club's
  timeline and conversations, stays on its author's profile, and says so there. Removing it from NoElons is still a job for
  moderators, with a public rule. A removed member can read the club but can't rejoin until they're let back in (`club_bans`).
- **Whatever club mods do is logged** in `moderation_actions` with the club's id. It shows on `/transparency` and on the
  club's own page, `/clubs/[handle]/log`. Only changes to who runs the club name anyone.
- **Membership is semi-private.** Everyone sees who runs a club and how many people are in it. Only members see who the
  others are, and profiles don't list clubs.
- **One owner, always.** A partial unique index allows only one, changes lock the club's row, and deleting your account hands
  your clubs to the mod (or else the member) who has been there longest, or closes them if nobody's left.
- Moderators can take a whole club down. Its page and its name go, and its posts stay with the people who wrote them.

### Events

An event is a club post with a row in `events`: a title, a place and a time. The post's words are what it's about, and the
post's page is the event's page. So replies, reports, blocks, reposts, taking it out of the club and deleting it all work
without knowing it's an event. `createPost` and `editPost` take an `event`; the rest is `services/events.ts`.

- **Times belong to a place.** The form sends what the clock on the wall will say, with an IANA time zone, and
  `lib/events.ts` turns that into a moment (it knows about clocks changing). Everyone sees the event's own time, and the
  browser adds yours if it's different. `over_at` is the end, or three hours after the start if there isn't one.
- **Who's going is for the club's members.** It says where someone will be. Everyone sees how many. If someone blocked you,
  you aren't shown that they're going. If you blocked them, you are, and it says so.
- **The list looks after itself.** Leaving a club or being removed takes you off what's coming up in it, and blocking
  someone takes each of you off the other's events. `event-rows.ts` has the pieces that run inside those transactions.
- **Plans change, in public.** An event can be changed until it's over, not just for an hour like other posts, and every
  version goes in its history. A change to the name, time or place tells everyone going, and so does cancelling. New news
  replaces old news, so nobody has five of them. Cancelling is for good, and leaves the event up.
- **Reminders without a worker.** Home shows what you're going to in the next 24 hours above the feed, worked out as the page
  loads. "Add to calendar" is a file (`/p/[id]/calendar`) with an alarm in it, so your phone does the rest. A push or an email
  needs the worker.
- Lists of events run in the order they happen, a page at a time. They aren't feeds, so they don't go through `loadFeed`.

### Today

A photo or a few words that are gone after 24 hours (`services/today.ts`). They live in their own table, `today_posts`, and
not in `posts`, so nothing meant to vanish can turn up in a feed, search, a hashtag page, RSS or a link preview.

- **For members only.** Anyone signed in can see someone's Today, from Home if they follow them or from the profile. Visitors
  can't, so search engines and archives never keep a copy. Blocks, mutes and suspensions apply as they do on profiles.
- **Nobody is told who looked, and we can't tell them.** Which ones you've seen is kept in your own browser
  (`components/today/seen.ts`) and never sent to us. A heart tells only the author. There's no count for anyone.
- **Nothing plays by itself.** It moves on when you tap, swipe or press a key, and it ends.
- **The row on Home** has you first, then the people you follow, whoever shared something last first. It isn't reordered by
  what you've seen or who you'd open. `todayFeed` looks up each person's newest one in the index, takes 100 people, and
  then loads theirs. Hidden words apply, and there's a switch for the whole row. Measured at 26 ms for someone who follows 1,000
  people, with 160,000 things up.
- **It's hidden the moment it expires,** because every query asks for what's still up (`up()`), using the database's clock.
  Then `sweepToday` erases it: the photo first, so a failure leaves a row to try again from. That's an hour after it expires, so a
  report sent just as something disappears still has something to show. Deleting one yourself erases it at once.
- **Moderators get to finish.** Something with an open report is kept until the report is dealt with, even if its author
  deletes it. Something moderators removed is kept for 30 days, so that can be undone. Its author sees that it was removed
  and why, for as long as it would have been up.
- Someone can have 20 up at once. Adding one locks their row, so two at the same moment can't both be the twentieth.

### Watch

Videos full screen, one after another (`/watch`, `/watch/everyone`, and `/watch/by/[username]` from a profile's Videos tab).
The feeds are `watchFeed` and `profileVideos`: newest first, no reposts, nothing from inside clubs except on the author's
own profile, and in Following, nothing that mentions a word you've hidden from Home.

- **It ends.** What's new to you comes first, then a page that says you're all caught up. Older ones load only if you ask.
  Each video plays once, and nothing moves on until you do.
- **We don't know what you watched.** The ones you've seen, and where the end was last time, are kept in your browser
  (`components/watch/memory.ts`). `lib/watch.ts` works out from them what's new. There's no view count, so there's
  nothing to rank by.
- **Sound starts off** and stays how you left it until you close the tab. Three `<video>` elements are reused for however
  many videos there are, because iPhones allow sound for each player that was touched and not for the whole page. If a
  browser refuses anyway, the video plays without it and offers the button again.
- **It keeps still for people who asked for that.** With reduced motion or data saving on, a video waits for its play button. One
  with a content warning isn't even loaded until you choose to see it.

### Optional feeds (roadmap)

The Charter allows *opt-in* feeds with published rules. Architecturally, a feed is just another skeleton generator:
`(viewer, cursor) → ordered post ids`. The plan is to let anyone publish one (as Bluesky does with feed generators),
with members subscribing explicitly. Hydration and moderation still happen on our side, so a third-party feed can
never surface removed or blocked content.

---

## 6. Hydration: skeleton → hydrate → present

`src/server/services/hydration.ts` turns ids into `PostView`s with a **constant number of queries per page**, no
matter the page size:

1. `posts ⨝ users` for the requested ids
2. media and link cards for those ids (one query each)
3. quoted posts, recursively hydrated **one level** deep (one query plus its own constant set)
4. usernames of reply-to authors (one query)
5. the viewer's likes, reposts, and bookmarks for those ids (three small queries)
6. the clubs the posts are in, and the viewer's role in each (two small queries, only when there are any)
7. the events among those club posts, and whether the viewer is going (two more, on the same terms)

It also decides **visibility state** (`ok | deleted | removed | unavailable`). Unavailable covers suspended authors and
anyone in the viewer's block/mute set. Components render tombstones instead of content, and feeds drop non-`ok` items.
Moderators get a `reveal` option to see removed content in the queue.

Why it matters:

- Feeds become interchangeable: SQL today, Redis or a search index or a third-party generator tomorrow.
- Authorisation lives in one place. A new feed can't forget to hide blocked users.
- View models (`src/server/views.ts`) are plain JSON-able objects, the same shapes a public REST API or ActivityPub
  serializer would emit.

---

## 7. Media pipeline

`src/server/media.ts`, via sharp/libvips:

- **Never trust the client:** the format is sniffed from bytes, and input is capped at 10 MB and 60 megapixels.
- `.rotate()` applies EXIF orientation, and then **all metadata is dropped** (GPS, camera serial, …). This is a Charter
  promise.
- Full size is ≤ 2048 px WebP at q82. The grid thumbnail is a 640×640 attention-cropped WebP. The dominant colour is
  stored as a loading placeholder.
- Avatars are 400×400 and banners 1500×500.
- A photo in Today is one WebP that fits in 1440×1920. `/media` gives it only to a signed-in member who can see the post, and
  tells the browser to keep it for ten minutes at most, or less if it goes sooner. It never comes from the CDN: `mediaUrl`
  always points these at the app.
- Keys are content-addressed by a fresh UUIDv7 (`p/2026/10/<id>.webp`), so a key's bytes **never change**: a new
  upload always gets a new key, and caches never serve a stale version. *Availability* can change, though. Before
  serving a post photo, `/media` checks that its post isn't deleted or removed and its author isn't suspended. Avatars
  and banners stop loading with a suspension too, except for moderators, whose copy is never cached. Other responses
  are cached for a day. If storage isn't answering, the reply is a 503 that nothing caches.
- **Where files are kept.** Behind a small interface (`put`, `get`, `delete`) are `S3Storage`, a private bucket at any S3
  service, and `LocalStorage`, a folder. Nothing outside reads either directly: a public bucket would go on showing what
  was removed. At startup the server tries the bucket out, and refuses to run if a stranger can read from it. See
  [ADR 9](adr/0009-private-bucket.md).
- **Deleting.** A service calls `eraseLater(tx, keys)` in the transaction that lets go of the files, then `eraseNow(keys)`
  (`server/erasure.ts`). What can't be deleted stays in `files_to_erase`, and housekeeping tries again every ten minutes.
- **A CDN** can go in front of `/media` later (`MEDIA_PUBLIC_BASE_URL`). First, removing a post or suspending someone has
  to tell the CDN to drop its copies, or they stay up for as long as a day.
- Photos are processed in the request (≈100–300 ms). Videos are converted before the post exists: see below.

### Video

One per post, up to a minute, instead of photos. See [ADR 10](adr/0010-videos-while-you-write.md).

- **Sending.** `POST /api/videos` asks for a place, `PUT /api/videos/[id]?from=` takes 4 MB pieces and answers with how much
  has arrived, `GET` says how it's getting on, and `DELETE` throws it away. These are routes and not Server Actions, because
  those run one at a time and can't show progress.
- **Converting.** `server/video/convert.ts` runs ffmpeg: H.264 and AAC, at most 1280 pixels and 30 frames a second, with
  nothing left of the original's metadata. Each server does one at a time (`services/videos.ts`).
- **Posting.** Until then the video is a row in `video_uploads`, and `/media` gives its files only to its author.
  `claimVideo` moves it to `post_media` in the transaction that makes the post. `storage_key` and `thumb_key` are its cover,
  so whatever shows a photo can show a video. `posts.has_video` lets feeds tell them apart. The photo grids leave videos out.
- **Playing.** `/media` streams it from storage and answers `Range`, without which Safari won't play it. Nothing plays until
  someone presses play, except in Watch (§5). One plays at a time, and it stops when it's scrolled away.
- **Captions** are lines with times in `post_media.captions`, typed in the composer or read from an `.srt` or `.vtt`. The page
  turns them into a track for the player. Hidden words are looked for in them too.

### Link previews

The first link in a post gets a card: title, description, picture, and the site it leads to. See
[ADR 8](adr/0008-server-side-link-previews.md).

- **We fetch it, not the reader.** `services/links.ts` reads the page once and keeps our own copy of the picture, so
  scrolling past a post tells the linked site nothing.
- **The fetcher only reaches the public internet** (`server/safe-fetch.ts`). It accepts plain web addresses on standard
  ports, resolves the name once, refuses it if *any* answer is a private or special address, and connects to exactly the
  address it checked. Every redirect goes through the same checks. One deadline covers each fetch, and size limits
  apply after decompression.
- **Authors can remove a card but not write one.** The composer asks `POST /api/link-preview` what a card will look
  like, and the server attaches its own copy when the post goes out. The API gives the same empty answer for every kind
  of failure, so it can't be used to map a network.
- **Cards name the real destination.** The host comes from the address after redirects, never from the page's own
  `og:site_name` or `og:url`. Characters that visually reorder text are stripped from titles.
- **A card is a snapshot.** `link_previews` rows are never updated. Looking a page up again makes a new row, so what a
  post showed when it was published is what it always shows.
- **Slow sites don't hold up posting.** The post is saved first. The action then waits up to two seconds for the card
  and lets the rest finish in `after()`.
- One attachment per post: photos, videos and quotes win over links. Links to NoElons itself don't get a card yet.
- Previews no post uses are swept after 48 hours, about once an hour, from the process that fetches them. That moves to
  the job queue when there is one.

---

## 8. Search, trends, discovery

- **Post search:** `websearch_to_tsquery('simple', q)` against the generated `tsvector`, newest first (we don't rank
  by engagement). Quoted phrases and `-exclusions` work for free. When the corpus outgrows Postgres FTS, the skeleton
  step moves to OpenSearch or Meilisearch, and hydration is unchanged.
- **Trends:** hashtags ranked by **distinct people** in the last 24 hours, then by post count. Counting people rather
  than posts makes trends far harder to game with one spammy account. The result is cached in-process for 60 seconds;
  at scale this becomes a Redis sorted set or a materialised view refreshed each minute. The rule is printed under the
  widget, because that's the whole algorithm.
- **Who to follow:** friends-of-friends, falling back to the most-followed accounts. Staff and people who haven't posted are
  left out. It's deterministic and explainable. Home shows the same list to members who follow fewer than five people, until
  they hide it (`FindPeople`).

---

## 9. Notifications

- Written inside the transaction that caused them (`notify()`), and skipped when the recipient has blocked or muted the
  actor. Undoing the cause (unlike, unrepost, unfollow, delete) deletes the notification, so like/unlike spam can't
  flood anyone.
- Read side: grouping happens at presentation time ("Lena and 3 others liked your post"). Replies, quotes, and mentions
  are always shown individually because they're conversations.
- News about something in Today goes when it does. The badge applies the same rule.
- The unread badge polls an indexed `COUNT` (`/api/notifications/unread`) on navigation and every 60 seconds. Upgrade
  path: SSE from a small fan-out service subscribed to Postgres `LISTEN/NOTIFY`, later Redis pub/sub, plus Web Push for
  the PWA.

---

## 10. Moderation and transparency

```mermaid
flowchart LR
  M["Member"] -- "report: rule + details" --> Q[("reports")]
  Q --> MOD["Moderator queue (/admin)"]
  MOD -- "remove / restore post" --> P[("posts.removed_at")]
  MOD -- "remove / restore from Today" --> TD[("today_posts.removed_at")]
  MOD -- "suspend / unsuspend" --> U[("users.suspended_at, sessions purged")]
  MOD -- "dismiss" --> Q
  MOD ==> LOG[("moderation_actions")]
  LOG ==> T["/transparency (public)"]
```

- Reports must cite a **rule code** from `src/lib/rules.ts`. Codes are stable identifiers: new ones are appended,
  never renumbered.
- The queue is sorted by urgency, then by how long a report has waited. Each rule in `lib/rules.ts` has a priority.
  Reports of threats, doxxing, intimate images and child safety are urgent, and also email every active moderator, at
  most once per quarter of an hour. The email says nothing about the report itself.
- `setRole` is the only way to give or take away moderator powers. It's run from the server (`npm run promote`) and
  always appears in the public log.
- Who can join (`site_settings.signup_mode`: open, invite or closed) is an admin's choice at `/admin`, and changing it
  goes in the public log too. `signUp` in `services/signups.ts` checks it in the same transaction that creates the
  account. A failed sign-up doesn't use up an invite, and two people can't share the last place. Moderators can see who
  invited whom, and a suspended member's invites stop working.
- Every action, including dismissals, appends to `moderation_actions`. `/transparency` renders it publicly with 30-day
  aggregates by rule. Moderator ids are stored for internal audit but **never** returned by the public query.
- Removal is reversible (appeals) and distinct from author deletion. Suspension purges sessions immediately, and
  hydration hides the suspended author's content everywhere. `getProfile` leaves out everything they wrote or uploaded on
  their profile too, so the page and its link preview (`lib/share.ts`) can't show it. Moderators ask for it by name.
- Moderators can't suspend admins, and only admins can suspend moderators.
- **Roadmap:** an appeals flow, community-elected moderators with term limits, published rule-change proposals with a
  30-day comment period (the Charter process), and composable moderation (subscribe to third-party labelers, as Bluesky
  does).

---

## 11. Security and privacy

| Threat | Mitigation |
| --- | --- |
| Credential theft | argon2id (OWASP params: 19 MiB, t=2). Login timing equalised with a dummy hash for unknown users. |
| Session theft / DB leak | 160-bit random tokens. The DB stores only `sha256(token)`. Cookies are `HttpOnly`, `SameSite=Lax`, and `Secure` when `PUBLIC_URL` is https. 30-day sliding expiry enforced server-side. Password change revokes every session. |
| Account recovery | `/forgot` gives the same answer, equally fast, whether or not the account exists. Links are 160-bit tokens stored as `sha256`, work once for one hour, and die if the password or address changes. At most three are live per account, and asking again doesn't cancel earlier ones, so a stranger can neither flood an inbox nor lock its owner out. Opening a link doesn't use it up, because mail scanners do that. Links are built from `PUBLIC_URL`, never the `Host` header. |
| Email addresses | Members confirm their address before posting (`mustConfirmEmail`, enforced in `requireAuthor`). A site that can't send email doesn't ask. Changing address needs the password and happens only when the new inbox confirms it. The old, confirmed address is warned straight away, and resetting the password cancels the change. Confirming takes a button press, because mail scanners open links. |
| Email | Mail to other machines must be encrypted (`requireTLS`). Production without `SMTP_URL` sends nothing rather than logging live reset links. Messages are plain text, with no tracking, and never include a display name. |
| CSRF | Mutations are Server Actions (POST-only, with Next's built-in Origin/Host check) or same-site cookies. No state-changing GETs. |
| XSS | User text is **tokenized and rendered as React text nodes**, never as HTML. Links get `rel="noopener noreferrer nofollow ugc"`. Media is served with `default-src 'none'`. |
| Open redirects | `?next=` must be a same-origin path (`/x`, not `//x` or `/\x`). |
| Server-side request forgery | Link previews are the only place we fetch an address a member supplies. See "Link previews" in §7 for the rules. |
| Malicious uploads | Re-encoded through libvips with format sniffing and pixel limits. Storage keys are validated against a strict regex and resolved inside the media root. |
| Abuse / brute force | Fixed-window rate limits on login (per IP+account *and* per account), signup, posting, interactions, and reports (in-memory now, Redis when multi-instance). The client IP is taken from `X-Forwarded-For` only at the hop our own proxy appended (`TRUST_PROXY_HOPS`, default 1), so spoofed entries are ignored. Production must run behind a reverse proxy/LB. |
| Races | Counter-changing writes are conditional (`… WHERE deleted_at IS NULL RETURNING`), lists lock their row before membership changes, edits lock the post, and follow/block between the same pair is serialised with a transaction-scoped advisory lock. |
| Clickjacking etc. | `X-Frame-Options: DENY`, `nosniff`, a strict `Referrer-Policy`, and a `Permissions-Policy` that disables camera, mic, geolocation, and FLoC. |
| Location leaks | All photo metadata stripped at upload. |
| Privacy by default | Likes and bookmarks are private, and only the owner sees their Likes tab. Mutes are invisible to the muted. |
| Right to leave | `/settings/export` produces a versioned JSON of everything. Account deletion cascades and fixes other people's counters. |

---

## 12. Scaling roadmap

| Stage | Members (MAU) | Shape | Add when… |
| --- | --- | --- | --- |
| **0: today** | ≤ ~50k | 1 app process + Postgres + disk | — |
| **1** | ~50k–500k | N stateless app replicas behind a load balancer · managed Postgres + 1–2 read replicas (route feed skeleton and hydration reads there) · S3/R2 + CDN for media · Redis for rate limits, trends, sessions cache · pg-boss job queue (notifications fan-out, email, media variants) · nightly counter reconciliation | p95 page > 300 ms, CPU > 60%, or a second instance is needed for availability |
| **2** | ~500k–5M | Redis timelines with hybrid fan-out (§5) · dedicated search (OpenSearch/Meilisearch) fed by logical replication/CDC · SSE/WebSocket gateway for live notifications · separate media workers (video) | Home skeleton p95 > 50 ms or write amplification visible |
| **3** | 5M+ | Partition `posts`, `likes`, and `notifications` by id range (UUIDv7 makes range partitioning natural) · move the fan-out service and feed generators out of the monolith · multi-region read replicas and CDN · federation relays | Single-primary write throughput becomes the bottleneck |

Things we deliberately **don't** do early: microservices, Kafka, GraphQL federation, and Kubernetes operators. Each has
a clear trigger above; until then they cost more in complexity than they return.

---

## 13. Federation (ActivityPub) plan

Making "your data leaves with you" literal means people can follow NoElons accounts from Mastodon, Threads, and the
rest of the fediverse, and move their account elsewhere without losing followers. The current model was chosen with
that in mind:

| ActivityPub concept | NoElons today | To add |
| --- | --- | --- |
| Actor (`Person`) | `users` row, `/@username` | `/users/{id}` actor JSON, RSA/Ed25519 keypair per user, WebFinger at `/.well-known/webfinger` |
| Object (`Note`) | `posts` row, stable `/p/{uuid}` URI | JSON-LD serializer (from `PostView`), `Image` attachments from `post_media` |
| `Create` / `Update` / `Delete` | createPost / editPost (revisions) / tombstones | outbox + signed delivery jobs (HTTP Signatures) via the job queue |
| `Announce` / `Like` / `Follow` | repost rows / likes / follows | inbox handler mapping remote activities onto the same services |
| `Move` | export format v1 | account migration endpoint plus alias verification |

Remote actors become `users` rows with a `domain` column and no password. Remote posts become `posts` rows with an
`ap_id`. Everything downstream (feeds, hydration, moderation, blocks) keeps working unchanged. Instance-level blocks
(defederation) become one more `hiddenAuthorIds`-style filter, and every one of them is published in the transparency
log.

---

## 14. Operations

- **Migrations:** `drizzle-kit generate` turns schema diffs into SQL files committed under `drizzle/`.
  `scripts/migrate.mjs` (plain JS, so it runs in the slim production image) applies them on boot. Servers that start
  together take turns, using a Postgres advisory lock. Migrations must stay
  backwards-compatible with the previous app version (expand, then contract) so rolling deploys work.
- **Startup checks:** `src/instrumentation.ts` runs `checkStartup` before the first request. Development defaults that
  would be dangerous on a real site (`src/server/settings.ts`) stop a production server from starting. A database that is
  slow to start doesn't.
- **Health:** `/api/health` says the server is running. `/api/ready` also asks the database, sharing one query between
  callers so that asking a lot can't tie up connections.
- **Housekeeping:** `src/server/housekeeping.ts`, started from the same file, erases what has expired in Today,
  videos nobody posted within a day, and files that couldn't be deleted earlier, when the server starts and every ten minutes after. With several servers, each batch is locked by whoever gets there first. The worker on
  the roadmap will take this over.
- **Backups:** continuous WAL archiving / PITR on the managed Postgres, and a bucket whose provider keeps several
  copies. Restores are drilled quarterly. Backups remember what the app has erased, so give them a limit (say 30 days). That
  includes old versions of files, if the bucket keeps any: none at all for `t/`. After a restore, the first housekeeping run erases what expired in the meantime.
- **Observability:** structured logs from actions (`[action] unexpected error`), Next's OpenTelemetry hook
  (`instrumentation.ts`, not connected yet) for traces, and Postgres `pg_stat_statements` for slow-query review. SLOs: home timeline
  p95 < 300 ms, post publish p95 < 800 ms with photos.
- **Deployment:** the `Dockerfile` builds a slim standalone Next server image that runs migrations, then
  `server.js`. `docker compose --profile full up` runs the whole stack locally. Any container host works (Fly, Render,
  Railway, ECS, k8s).
- **CI:** GitHub Actions runs typecheck, unit and integration tests against Postgres and a storage server, and a
  production build on every push. A second job builds the Docker image, starts it and gives it a video
  (`scripts/try-video.mjs`), because the image has its own ffmpeg.

---

## 15. Decision records

- [0001: Modular monolith on Next.js](adr/0001-modular-monolith.md)
- [0002: Postgres is the only stateful dependency (for now)](adr/0002-postgres-only.md)
- [0003: UUIDv7 ids and keyset pagination](adr/0003-uuidv7-keyset-pagination.md)
- [0004: Feeds are skeletons + hydration; fan-out-on-read first](adr/0004-skeleton-hydration-feeds.md)
- [0005: Process media at upload; never-reused keys](adr/0005-media-at-upload.md)
- [0006: A public moderation log](adr/0006-public-moderation-log.md)
- [0007: Database sessions, not JWTs](adr/0007-database-sessions.md)
- [0008: Link previews are fetched by the server and kept as snapshots](adr/0008-server-side-link-previews.md)
- [0009: Members' files live in a private bucket, and deletions are kept track of](adr/0009-private-bucket.md)
