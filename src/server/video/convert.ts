/**
 * Turns whatever a phone or a camera made into one kind of video that plays
 * everywhere: H.264 and AAC in an MP4, at most 1280 pixels and 30 frames a
 * second. Everything else in the file is left behind, including where it was
 * filmed.
 *
 * The file comes from a stranger, so ffmpeg is told to read it as a video file
 * and nothing else. Some formats it knows can point at other files or at
 * addresses on the internet, and this must never open one.
 */
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { constants, setPriority } from "node:os";
import path from "node:path";
import { LIMITS } from "@/lib/limits";
import { AppError } from "../errors";

const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";
const FFPROBE = process.env.FFPROBE_PATH || "ffprobe";
/** What phones, cameras and editors make. ffmpeg can read hundreds more, and each is a way in for a file made to break it. */
const CODECS = "h264,hevc,av1,libdav1d,libaom-av1,vp8,vp9,mpeg4,h263,prores,mjpeg,aac,mp3,mp3float,opus,libopus,vorbis,ac3,eac3,alac,flac,amrnb,amrwb,pcm_s16le,pcm_s16be,pcm_s24le,pcm_s24be,pcm_f32le,pcm_mulaw,pcm_alaw";
const ONLY_VIDEO_FILES = ["-protocol_whitelist", "file", "-format_whitelist", "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm", "-codec_whitelist", CODECS];

const MAX_SIDE = 1280;
/** Makes it fit, never bigger than it was. `sar` is for old cameras, whose pixels aren't square. Encoders need even sizes. */
const fit = `min(1,min(${MAX_SIDE}/(iw*sar),${MAX_SIDE}/ih))`;
const even = (size: string) => `'max(2,2*trunc(${size}*${fit}/2+0.001))'`;
const FIT = `scale=w=${even("iw*sar")}:h=${even("ih")}`;
/** Encoders round up to a whole frame, so a 60 second video can be a little over. */
export const MAX_MS = LIMITS.videoSeconds * 1000 + 600;
const PROBE_MS = 20_000;
const CONVERT_MS = 10 * 60_000;

type Run = { timeoutMs: number; signal?: AbortSignal; onLine?: (line: string) => void };

function run(program: string, args: string[], { timeoutMs, signal, onLine }: Run): Promise<string> {
  return new Promise((resolve, reject) => {
    // It gets none of our settings: nothing in there is its business.
    const child = spawn(program, args, { stdio: ["ignore", "pipe", "pipe"], env: { PATH: process.env.PATH ?? "" } as unknown as NodeJS.ProcessEnv, signal, timeout: timeoutMs, killSignal: "SIGKILL" });
    let out = "";
    let err = "";
    let rest = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      if (!onLine) return void (out.length < 1_000_000 && (out += chunk));
      const lines = (rest + chunk).split("\n");
      rest = lines.pop()!;
      lines.forEach(onLine);
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (err = (err + chunk).slice(-2000)));
    child.on("error", reject);
    child.on("spawn", () => {
      try {
        // People waiting for a page come first.
        setPriority(child.pid!, constants.priority.PRIORITY_LOW);
      } catch {
        /* it still works, only less politely */
      }
    });
    child.on("close", (code, killedBy) => (code === 0 ? resolve(out) : reject(new Error(`${path.basename(program)} ${killedBy ? `was stopped (${killedBy})` : `failed (${code})`}: ${err.trim()}`))));
  });
}

type Stream = {
  index: number;
  codec_name?: string;
  codec_type?: string;
  width?: number;
  height?: number;
  duration?: string;
  color_transfer?: string;
  disposition?: { attached_pic?: number };
};

/** What we need to know about a video file. */
export type Probe = { picture: number; hdr: boolean; ms: number | null; width: number; height: number; sound: number | null };

async function probe(file: string): Promise<Probe | null> {
  const args = ["-v", "error", ...ONLY_VIDEO_FILES, "-print_format", "json", "-show_streams", "-show_format", file];
  const { streams = [], format } = JSON.parse(await run(FFPROBE, args, { timeoutMs: PROBE_MS })) as { streams?: Stream[]; format?: { duration?: string } };
  // A song's cover is a "video" with one picture in it.
  const video = streams.find((s) => s.codec_type === "video" && !s.disposition?.attached_pic);
  if (!video?.width || !video.height) return null;
  const seconds = Number(format?.duration ?? video.duration);
  return {
    picture: video.index,
    hdr: video.color_transfer === "arib-std-b67" || video.color_transfer === "smpte2084",
    ms: seconds > 0 ? Math.round(seconds * 1000) : null,
    width: video.width,
    height: video.height,
    // Newer iPhones add a second soundtrack that only Apple can read.
    sound: streams.find((s) => s.codec_type === "audio" && CODECS.split(",").includes(s.codec_name ?? ""))?.index ?? null,
  };
}

const TOO_LONG = `Videos can be up to ${LIMITS.videoSeconds} seconds. Make this one shorter, then try again.`;

/** Quick checks, so somebody with the wrong file hears it straight away. */
export async function inspect(file: string): Promise<Probe> {
  const found = await probe(file).catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT") throw err;
    return null;
  });
  if (!found) throw new AppError("That file isn't a video we can read. MP4, MOV and WebM work.");
  if (found.width * found.height > 4096 * 4096) throw new AppError("That video's picture is too big. 4K is the most we can take.");
  if (found.ms && found.ms > MAX_MS) throw new AppError(TOO_LONG);
  return found;
}

/**
 * HDR is what recent phones film in. Shown as it is on an ordinary screen it
 * looks grey, so it's brought down to ordinary brightness.
 */
const FROM_HDR = [
  "zscale=pin=bt2020:min=bt2020nc:t=linear:npl=203",
  "format=gbrpf32le",
  "zscale=p=bt709",
  "tonemap=mobius:param=0.7:peak=4.9:desat=0",
  "zscale=t=bt709:m=bt709:r=tv",
];

export type Converted = { file: string; cover: Buffer; width: number; height: number; ms: number; sound: boolean };

/** `onProgress` gets 0 to 100. Leaves its files in `folder`, for the caller to clean up. */
export async function convert(source: string, from: Probe, folder: string, onProgress: (percent: number) => void = () => {}, signal?: AbortSignal): Promise<Converted> {
  const file = path.join(folder, "video.mp4");
  const filters = [
    FIT,
    "setsar=1",
    ...(from.hdr ? FROM_HDR : []),
    "format=yuv420p",
  ];
  const total = from.ms ?? MAX_MS;
  // prettier-ignore
  const args = [
    "-hide_banner", "-nostdin", "-loglevel", "error", "-y", "-progress", "pipe:1", "-nostats",
    ...ONLY_VIDEO_FILES, "-i", source,
    "-map", `0:${from.picture}`, ...(from.sound === null ? [] : ["-map", `0:${from.sound}`]), "-sn", "-dn", "-map_metadata", "-1", "-map_chapters", "-1",
    // A little past the limit: enough to notice a file that lied about its length.
    "-t", String(MAX_MS / 1000 + 1),
    "-vf", filters.join(","), "-fpsmax", "30",
    "-c:v", "libx264", "-preset", "veryfast", "-profile:v", "high", "-crf", "23", "-maxrate", "3M", "-bufsize", "6M", "-g", "60",
    ...(from.hdr ? ["-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709"] : []),
    "-c:a", "aac", "-b:a", "128k", "-ac", "2", "-ar", "48000",
    // The index goes first, so it starts playing before it has all arrived.
    "-movflags", "+faststart", file,
  ];
  await run(FFMPEG, args, {
    timeoutMs: CONVERT_MS,
    signal,
    onLine: (line) => {
      const at = Number(line.match(/^out_time_us=(\d+)/)?.[1]);
      if (at) onProgress(Math.min(99, Math.round(at / 10 / total)));
    },
  });
  const made = await probe(file);
  if (!made?.ms) throw new Error("the converted video has no length");
  if (made.ms > MAX_MS) throw new AppError(TOO_LONG);

  // The clearest of the first frames. The very first is often black, or blurred by pressing the button.
  const cover = path.join(folder, "cover.png");
  await run(FFMPEG, ["-hide_banner", "-nostdin", "-loglevel", "error", "-y", "-i", file, "-an", "-vf", "thumbnail=45", "-frames:v", "1", cover], { timeoutMs: PROBE_MS, signal });
  return { file, cover: await readFile(cover), width: made.width, height: made.height, ms: made.ms, sound: made.sound !== null };
}

let checked = false;

/** Null if this server can take videos, or what's wrong. Asks until the answer is good, then remembers. */
export async function videoProblem(): Promise<string | null> {
  if (checked) return null;
  try {
    const [encoders, filters] = await Promise.all([run(FFMPEG, ["-hide_banner", "-encoders"], { timeoutMs: PROBE_MS }), run(FFMPEG, ["-hide_banner", "-filters"], { timeoutMs: PROBE_MS }), run(FFPROBE, ["-version"], { timeoutMs: PROBE_MS })]);
    const missing = [...["libx264", "aac"].filter((e) => !encoders.includes(` ${e} `)), ...["zscale", "tonemap", "thumbnail"].filter((f) => !filters.includes(` ${f} `))];
    checked = !missing.length;
    return missing.length ? `This ffmpeg was built without ${missing.join(", ")}.` : null;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "ENOENT" ? "ffmpeg isn't installed." : `ffmpeg doesn't run: ${(err as Error).message}`;
  }
}
