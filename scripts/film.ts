/**
 * Short films for the demo: a slow look around one of the scenes in art.ts,
 * with sound made from noise. Like the pictures, they need no network.
 */
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { render, SCENES, type SceneName } from "./art";

const run = promisify(execFile);

const SOUNDS = {
  /** Waves, in and out every eight seconds. */
  sea: "anoisesrc=color=brown:amplitude=0.9:seed=7,highpass=f=80,lowpass=f=1400,tremolo=f=0.125:d=0.85,volume=0.9",
  wind: "anoisesrc=color=pink:amplitude=0.4:seed=3,lowpass=f=500,tremolo=f=0.15:d=0.6,volume=0.8",
  /** A kitchen fan, more or less. */
  hum: "anoisesrc=color=brown:amplitude=0.5:seed=5,lowpass=f=260,volume=0.8",
} as const;

export type Film = { scene: SceneName; seed: number; w: number; h: number; seconds: number; sound?: keyof typeof SOUNDS };

/** Makes one and hands it to `use`, then throws the file away. */
export async function withFilm<T>({ scene, seed, w, h, seconds, sound }: Film, use: (file: string) => Promise<T>): Promise<T> {
  const folder = await mkdtemp(path.join(tmpdir(), "noelons-film-"));
  try {
    const [still, film] = [path.join(folder, "still.jpg"), path.join(folder, "film.mp4")];
    await writeFile(still, await render(SCENES[scene](seed, w * 2, h * 2)));
    // Drifts across the middle of a picture twice the size, so the movement is smooth.
    const drift = `crop=w=iw*0.8:h=ih*0.8:x='(iw-ow)*(0.5-0.5*cos(PI*t/${seconds}))':y='(ih-oh)*(0.5+0.4*sin(PI*t/${seconds}))',scale=${w}:${h}`;
    const hear = sound ? ["-f", "lavfi", "-t", String(seconds), "-i", SOUNDS[sound], "-c:a", "aac"] : [];
    await run("ffmpeg", ["-v", "error", "-y", "-loop", "1", "-framerate", "30", "-t", String(seconds), "-i", still, ...hear, "-vf", drift, "-pix_fmt", "yuv420p", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", film]);
    return await use(film);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
