<p align="center">
  <img src="src/app/icon.svg" width="72" alt="NoElons logo: a red stop sign that says NO" />
</p>

<h1 align="center">NoElons</h1>
<p align="center"><strong>Social media, minus the billionaire.</strong><br/>
The best of old-school Twitter and early Instagram — a chronological timeline, a photo grid, real conversations — on a network nobody gets to own.</p>

---

## What it is

- **Chronological, always.** Home is the people you follow, newest first. No "For You", no paid reach.
- **Photos + posts.** Every profile has a Photos tab; there's a global Photos grid; posts take up to 4 photos with alt text.
- **Short videos.** Up to a minute, with captions. In a post they wait until you press play, and where it was filmed is taken out.
- **Watch.** The same videos full screen, from the people you follow, newest first. Each plays once, you decide when to move on, and it ends when you've seen what's new.
- **Links look good and stay private.** Posts show a preview card, fetched by the server so linked sites never see who's reading.
- **Old-school Twitter energy.** Replies & self-threads, reposts & quotes, hashtags & trends, Lists, the public "Everyone" timeline, pinned posts, RSS.
- **Clubs.** A page, members, a timeline and mods for each thing you're into. Anyone can read one, and you choose which reach your Home.
- **Events in clubs.** A time, a place and who's going. Everyone going hears about it if plans change.
- **Today.** A photo or a few words, gone after 24 hours. Nobody is told who looked, nothing plays by itself, and it ends.
- **Receipts.** Edits keep a public history. Every moderation action is published in a **transparency log**.
- **Nice to read.** Scroll as far as you like and Back keeps your place, new posts wait until you ask, and Home tells you when you're all caught up. Press `?` for keyboard shortcuts.
- **Calm by design.** Private likes, optional hidden counts ("Calm mode"), grouped notifications.
- **Your data leaves with you.** One-click JSON export, RSS per profile, account deletion that actually deletes. Federation (ActivityPub) is next.

Read the thinking behind it:

- 📦 [**Product brief**](docs/PRODUCT.md) — the IG × old-Twitter blend, *what else* to add, personas, roadmap, business model, risks
- 🏗️ [**Architecture**](docs/ARCHITECTURE.md) — system design, data model, timelines at scale, hydration, media, moderation, security, federation plan
- 🧭 [**Decision records**](docs/adr) — the why behind the big choices
- 🗺️ [**Roadmap: what's next**](docs/ROADMAP.md) — the next 5 moves, the launch checklist, and the founder-only decisions

## Quick start

Requirements: Node 22+, and Postgres 16 (Docker is easiest). For videos you also need [ffmpeg](https://ffmpeg.org/download.html):
`brew install ffmpeg` on a Mac, `sudo apt install ffmpeg` on Ubuntu or Debian. Without it everything else works, but some tests
fail.

```bash
docker compose up -d db          # Postgres on :5432 (user/pass/db: noelons)
cp .env.example .env
npm install
npm run db:migrate
npm run db:seed                  # demo people, photos, videos, threads, clubs, events, a day of Today, moderation history
npm run dev                      # http://localhost:3000
```

Log in as **`demo`** / **`noelons-demo`** (or any seeded user: `maya`, `theo`, `priya`, `kofi`, `lena`, …).
**`mod_alex`** is a moderator (see `/admin`), **`noelons`** is an admin.

Make your own account a moderator: `npm run promote -- yourname moderator`.

### Run the whole thing in Docker

```bash
docker compose --profile full up --build    # app on :3000, migrations run on boot
```

### Going live

A production server checks its settings before it starts, and says what's wrong if it can't. It needs:

- **`PUBLIC_URL`**: the site's address, starting with `https://`.
- **`DATABASE_URL`**: a Postgres database with its own password, not the example one.
- **No demo accounts with staff powers.** Everyone knows their password. Run migrations only, and don't seed.

It also warns you if `SMTP_URL` (outgoing email) is missing, if photos are only on this server's disk, or if `ffmpeg` isn't
installed (the Docker image has it). Set `FFMPEG_PATH` and `FFPROBE_PATH` if it's somewhere unusual. With `PUBLIC_URL`
on `localhost` it skips the strict checks, so you can try the production build on your own computer.

Then decide who can join. Anyone can at first.

1. Sign up for your own account on the site.
2. Make it an admin, with `DATABASE_URL` set to the live database: `npm run promote -- yourname admin`.
3. Open `/admin` and choose **Anyone**, **People with an invite** or **Nobody**. It takes effect straight away, and shows up
   in the public log.

Members can invite five people each at `/invite`. Admins can make links for a whole group.

Point your host's health checks at these:

| Address | Meaning | If it fails |
| --- | --- | --- |
| `/api/health` | The server is running | Restart it. The Docker image checks this one itself. |
| `/api/ready` | It can reach the database too | Send visitors elsewhere. Restarting won't help. |

### Setting up email

Without email, members can't reset a password and moderators don't hear about urgent reports. Any provider with SMTP
works. These steps use [Resend](https://resend.com), because it's free for 3,000 emails a month and you can try it before
you have a domain.

**Try it now, on your own computer**

1. Sign up at Resend and create an API key. "Sending access" is enough.
2. Put these in `.env`, with your key:

   ```
   SMTP_URL=smtps://resend:YOUR_API_KEY@smtp.resend.com:465
   EMAIL_FROM=NoElons <onboarding@resend.dev>
   ```

3. Send yourself an email. For now it has to be the address you signed up to Resend with:

   ```bash
   npm run email:test -- you@example.com
   ```

**Before anyone else joins**

1. In Resend, add a domain you own. They recommend a subdomain, such as `mail.example.com`.
2. Copy the DNS records it shows you to wherever you manage the domain, and wait until Resend says it's verified. Add a
   DMARC record too.
3. Change `EMAIL_FROM` to an address on exactly that domain, such as `NoElons <no-reply@mail.example.com>`.
4. Set `SMTP_URL` and `EMAIL_FROM` on the server too. It tries the login when it starts, and logs what to fix.

Leave open and click tracking off. The free plan sends at most 100 emails a day, and every signup uses one, so upgrade
before inviting more people than that in a day.

Treat the API key like a password: anyone who has it can send email as you. `.env` isn't committed.

### Keeping photos and videos safe

Photos and videos start out as files in `MEDIA_DIR`. If that disk breaks, they're gone: we don't keep originals. Before real people post
theirs, move them to a bucket at a storage service. Any that speaks S3 works. [Cloudflare R2](https://developers.cloudflare.com/r2/)
is a good first choice: 10 GB is free, and showing photos doesn't cost extra (checked in December 2026). Expect to be asked
for a payment card.

1. Create a bucket and leave it **private**. Don't give it a public address. The site shows photos itself, after checking who
   may see them, and won't start if strangers can read the bucket.
2. Create an API token that can read and write objects **in that bucket only**. You get an access key and a secret.
3. Set these on the server:

   ```
   S3_ENDPOINT=https://YOUR_ACCOUNT_ID.r2.cloudflarestorage.com
   S3_BUCKET=noelons
   S3_ACCESS_KEY_ID=...
   S3_SECRET_ACCESS_KEY=...
   ```

   Other services have their own address, and usually want `S3_REGION` too.
4. If there are photos already, stop the site and copy them over with the same settings. It tries the bucket out first. If it's
   interrupted, run it again:

   ```bash
   npm run media:copy
   ```

5. Start the site. The log says so if the bucket doesn't work. Once you've seen that photos load, delete the old folder: it
   still has the ones people delete from now on. For the same reason, don't run the copy again later.

Some services can keep old versions of deleted files. If you turn that on, have them expire within 30 days, or "deleted" won't
be true. Treat the secret like a password.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Next.js dev server |
| `npm run build` / `npm start` | Production build / server |
| `npm run typecheck` | Generate Next route types + `tsc` |
| `npm test` | Unit tests + service integration tests against a throwaway Postgres DB (`noelons_test`, override with `TEST_DATABASE_URL`). DB suites are skipped locally if Postgres isn't reachable. To test photo storage against a real server too: `docker compose --profile bucket up -d bucket`, then set `TEST_S3_ENDPOINT=http://localhost:7070` |
| `npm run db:generate` | Diff `src/server/db/schema.ts` → new SQL migration in `drizzle/` |
| `npm run db:migrate` | Apply migrations |
| `npm run db:seed` | Seed demo data (only into an empty DB) |
| `npm run db:reset` | Drop everything, migrate, seed (dev only). Refuses a database that isn't on this computer |
| `npm run email:test -- <address>` | Send one real email with your settings, or say what to fix |
| `npm run media:copy` | Copy photos from `MEDIA_DIR` to your bucket, when moving to one |
| `npm run promote -- <user> [role]` | Make someone a `moderator` / `admin` / `user`. Published in the transparency log |

## Stack

**Next.js 16** (App Router, React Server Components, Server Actions) · **React 19** · **TypeScript** ·
**PostgreSQL 16** via **Drizzle ORM** · **Tailwind CSS 4** · **sharp** (image pipeline) · **argon2id** · **Vitest**.

One app + one database. See [ARCHITECTURE.md](docs/ARCHITECTURE.md) for how it scales past that, and when.

## Project layout

```
src/app/            routes, layouts, server actions (thin adapters)
src/components/     UI — server components by default, client islands for interactivity
src/server/         the domain: db schema, auth, services (posts, feeds, hydration, moderation…), media, storage
src/lib/            pure shared logic: ids, text tokenizer, validation, rules, limits
drizzle/            SQL migrations
scripts/            migrate, seed (+ a tiny generative-art kit for demo photos), reset, promote
tests/              vitest suites
docs/               product brief, architecture, ADRs
```

## Configuration

| Variable | Default | Notes |
| --- | --- | --- |
| `DATABASE_URL` | `postgres://noelons:noelons@localhost:5432/noelons` | Required in production |
| `PUBLIC_URL` | `http://localhost:3000` | Absolute links (RSS, export, emails). Required in production, starting with `https://`, which also turns on `Secure` cookies. |
| `SMTP_URL` | | Outgoing email, e.g. `smtps://user:password@smtp.example.com`. Any provider works. Without it, development prints emails in the terminal. Production can't reset passwords, and doesn't ask members to confirm their address. Production also needs `PUBLIC_URL`. |
| `EMAIL_FROM` | `NoElons <no-reply@your-domain>` | Who emails come from. Your provider must allow this address. |
| `MEDIA_DIR` | `./.data/media` | The folder photos are kept in, when there's no bucket |
| `FFMPEG_PATH`, `FFPROBE_PATH` | `ffmpeg`, `ffprobe` | The programs that convert videos |
| `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | | A private bucket to keep photos in instead. All four or none. See "Keeping photos and videos safe" |
| `S3_REGION` | `auto` | The bucket's region. `auto` suits Cloudflare R2 |
| `MEDIA_PUBLIC_BASE_URL` | `/media` | The address of a CDN that gets its copies from the app's `/media`, **never** from the bucket: the app checks who may see a photo. A removed photo can stay in a CDN for up to a day. Photos in Today never go through it |
| `DATABASE_POOL_MAX` | `10` | Connections per app instance |
| `TRUST_PROXY_HOPS` | `1` | How many proxies (LB/CDN) sit in front of the app; used to read the real client IP for rate limits |
| `SEED_PASSWORD` | `noelons-demo` | Password for seeded accounts |

## License

AGPL-3.0 — if you run a modified NoElons for others, share your changes. Nobody owns it, remember?
