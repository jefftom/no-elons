/** Short videos to test with, made by ffmpeg. */
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);
export const clips = await mkdtemp(path.join(tmpdir(), "noelons-clips-"));
export const removeClips = () => rm(clips, { recursive: true, force: true });

export async function ffmpeg(name: string, ...args: string[]): Promise<string> {
  const file = path.join(clips, name);
  await exec("ffmpeg", ["-v", "error", "-y", ...args, file]);
  return file;
}

/** Two seconds with a tone, as a phone would send it: upright, but stored lying down, with the place it was filmed. */
export const phoneClip = async () => {
  const flat = await ffmpeg("flat.mov", ..."-f lavfi -i testsrc2=s=640x360:r=30:d=2 -f lavfi -i sine=d=2 -c:v libx264 -preset ultrafast -pix_fmt yuv420p -c:a aac -metadata location=+52.3676+004.9041/ -metadata title=secret -movflags use_metadata_tags".split(" "));
  return ffmpeg("phone.mov", "-display_rotation", "-90", "-i", flat, ..."-c copy -map_metadata 0 -movflags use_metadata_tags".split(" "));
};

export async function look(file: string) {
  const { stdout } = await exec("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", file]);
  const { streams, format } = JSON.parse(stdout) as { streams: Array<Record<string, string | number | undefined>>; format: { tags?: Record<string, string>; duration: string } };
  return { video: streams.find((s) => s.codec_type === "video")!, audio: streams.find((s) => s.codec_type === "audio"), tags: format.tags ?? {}, seconds: Number(format.duration), count: streams.length };
}

/** The average colour of the frame halfway, 0 to 255 for each of red, green and blue. */
export async function colourOf(file: string): Promise<number[]> {
  const raw = path.join(clips, `colour-${Math.random()}.rgb`);
  await exec("ffmpeg", ["-v", "error", "-y", "-ss", "0.5", "-i", file, "-frames:v", "1", "-vf", "scale=1:1:flags=area", "-pix_fmt", "rgb24", "-f", "rawvideo", raw]);
  return [...(await readFile(raw))];
}
