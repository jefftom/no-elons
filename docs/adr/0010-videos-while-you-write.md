# ADR 0010: Videos are converted while their author writes

- **Status:** accepted
- **Date:** 2026-12-25

## Context

Phones film in formats that not every browser plays, in sizes nobody wants to download, and they write down where they
were. So every video has to be converted, which takes seconds and all of a server's processor. That can't happen inside
the request that makes the post, as it does for photos ([ADR 5](0005-media-at-upload.md)). The roadmap's answer was a job
queue and a separate worker.

With a queue, the post exists before its video does. Then every feed needs a rule for posts that aren't ready, a post can
fail after it was "posted", and it turns up below newer ones, because feeds are ordered by when a post was made.

## Decision

1. **The video is sent and converted while the author is still writing.** Post becomes available when it's ready. A post
   with a video is therefore always whole, and as new as it says it is.
2. **The server that receives it converts it**, one at a time, at low priority. There's no queue that survives a restart:
   the author is looking at the screen, so if the server stops they're told, and send it again. `video_uploads` holds what
   isn't posted yet. Its server says it's alive every ten seconds, and a day later what nobody posted is erased.
3. **It's sent in pieces** of 4 MB, each its own request. A phone that loses its connection carries on where it was, and no
   proxy's limit on size or time gets in the way.
4. **One result: H.264 and AAC in an MP4**, at most 1280 pixels, 30 frames a second and 60 seconds. It plays everywhere, a
   minute is 20 MB at most, and browsers can ask for it piece by piece. HDR is brought down to ordinary brightness.
   Everything else in the file is left behind, including the place.
5. **ffmpeg is a program we run, not a library**, so a file that crashes it crashes nothing else. It gets none of our
   settings, has a time limit, and may only open video files with common codecs. Some formats can point at other files or
   at addresses on the internet. It never reads those.
6. **A video's row is a photo's row with more in it.** The cover goes where the photo would be, so link previews and
   quotes work without knowing about videos.

## Consequences

- No new service to run. The app's server needs `ffmpeg`, which the Docker image has. Without it, everything but videos
  works.
- Converting a minute of video takes roughly 10 to 30 seconds of a whole processor, and the next person waits for it. When
  that's a problem, `services/videos.ts` is the place for a real queue and `server/video/convert.ts` moves to another machine as it is.
- With several servers, all the pieces of one video have to reach the same one. The load balancer has to send a person to the
  same server each time.
- We keep one size, not several that adapt to the connection (HLS). For a minute at most that's enough. It would be the
  next step if people on slow phones wait too long.
- We don't keep the original, as with photos.
