# ADR 0009: Members' files live in a private bucket, and deletions are kept track of

- **Status:** accepted
- **Date:** 2026-12-25

## Context

Photos were files on one server's disk. We don't keep originals ([ADR 5](0005-media-at-upload.md)), so losing the disk
means losing every photo. Video will need far more room than one disk has.

Moving to a bucket raises a second question. The usual setup makes the bucket public and lets browsers load straight from
it. Then "deleted", "removed by a moderator", "suspended" and "gone after 24 hours" would all depend on the file being
erased from the bucket, and until now a deletion that failed was ignored and never tried again.

## Decision

1. `S3Storage` speaks plain S3: save, read, delete and "how big is it". Any provider will do, and moving is a copy.
   Requests are signed with `aws4fetch`, one small file with no dependencies, instead of the AWS SDK.
2. **The bucket is private.** `/media` stays the only way to a file, so it can check who may see it every time. The server
   tries the bucket out when it starts, and won't run if a stranger can read from it.
3. A bucket that isn't answering doesn't stop the server from starting. Photos get a "try again" (503) that nothing
   caches, which is never confused with "there's no such photo" (404).
4. **Erasing is a list, not a hope.** The key goes into `files_to_erase` in the same transaction that lets go of the file. It's
   deleted straight away, and stays on the list until that has worked. Housekeeping tries again every ten minutes.
5. The disk stays an option, for development and for one small server that's backed up.

## Consequences

- Losing the server no longer loses the photos, and several servers can share them.
- Every photo passes through the app. That's a query and a read per picture until a CDN sits in front of `/media`.
- A CDN may go on showing a removed photo for up to a day. Telling it to drop one (a purge) has to come before we use one.
- The startup check finds a bucket that's open at its S3 address. It can't see other ways to open one, such as a public
  web address in the provider's own settings.
- If a server dies between saving a photo and saving its post, the file is left behind. Nobody can load it, because
  no post points at it.
- Tests run against a pretend bucket that misbehaves on purpose. CI also uses a real server, `versitygw`, because MinIO, which
  the roadmap named, is no longer maintained.
