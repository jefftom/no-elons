/**
 * Checks that a finished server can take a video: signs in as a made-up
 * member, sends the kind of video a recent phone makes, and waits until it
 * plays. CI runs this inside the Docker image. Plain JS, because the image has
 * no TypeScript. It puts a member in the database, so only ever a local one.
 */
import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const site = process.env.PUBLIC_URL ?? "http://localhost:3000";
if (new URL(site).hostname !== "localhost") throw new Error("This is only for trying things out on your own computer.");
const at = `http://127.0.0.1:${process.env.PORT ?? 3000}`;
const PIECE = 4 * 1024 * 1024;

const postgres = createRequire(`${process.cwd()}/`)("postgres");
const sql = postgres(process.env.DATABASE_URL, { max: 1 });
const id = randomUUID();
const token = Array.from(randomBytes(32), (b) => "abcdefghijklmnopqrstuvwxyz234567"[b % 32]).join("");
const name = `video_${id.slice(0, 8)}`;
await sql`insert into users (id, username, email, email_verified_at, password_hash, display_name) values (${id}, ${name}, ${`${name}@example.com`}, now(), 'none', 'Video check')`;
await sql`insert into sessions (id, user_id, expires_at) values (${createHash("sha256").update(token).digest("hex")}, ${id}, now() + interval '10 minutes')`;

async function api(path, init = {}) {
  const res = await fetch(at + path, { ...init, headers: { ...init.headers, Cookie: `noelons_session=${token}` } });
  if (!res.ok) throw new Error(`${init.method ?? "GET"} ${path}: ${res.status} ${await res.text()}`);
  return res;
}

try {
  // HDR, as recent phones film, because that's what needs the most from ffmpeg.
  const file = "/tmp/try-video.mov";
  execFileSync("ffmpeg", ["-v", "error", "-y", ..."-f lavfi -i testsrc2=s=1920x1080:r=30:d=3 -f lavfi -i sine=d=3 -pix_fmt yuv420p10le -c:v libx265 -preset ultrafast -x265-params log-level=none -color_primaries bt2020 -color_trc arib-std-b67 -colorspace bt2020nc -c:a aac".split(" "), file]);
  const film = readFileSync(file);
  const { id: video } = await (await api("/api/videos", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bytes: film.length }) })).json();
  for (let from = 0; from < film.length; ) ({ received: from } = await (await api(`/api/videos/${video}?from=${from}`, { method: "PUT", body: film.subarray(from, from + PIECE) })).json());
  let status;
  for (let i = 0; i < 120; i++) {
    status = await (await api(`/api/videos/${video}`)).json();
    if (status.state !== "converting") break;
    await new Promise((done) => setTimeout(done, 500));
  }
  if (status.state !== "ready") throw new Error(`It ended up ${status.state}: ${status.problem}`);
  const part = await api(status.video.url, { headers: { Range: "bytes=0-99" } });
  if (part.status !== 206 || (await part.arrayBuffer()).byteLength !== 100) throw new Error(`Asking for a part of it gave ${part.status}`);
  if ((await fetch(at + status.video.url)).status !== 404) throw new Error("A stranger can see it before it's posted");
  await api(`/api/videos/${video}`, { method: "DELETE" });
  console.log(`✓ took a ${film.length} byte video: ${JSON.stringify(status.video)}`);
} finally {
  await sql`delete from users where id = ${id}`;
  await sql.end();
}
