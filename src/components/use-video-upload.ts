"use client";

import { useEffect, useRef, useState } from "react";
import { clock } from "@/lib/captions";
import { LIMITS } from "@/lib/limits";
import type { VideoUploadView } from "@/server/services/videos";

/** A video on its way into a post. */
export type VideoDraft = {
  id: string | null;
  /** The file on this device, to look at until ours is ready. */
  localUrl: string;
  phase: "sending" | "converting" | "ready" | "failed";
  progress: number;
  ahead: number;
  problem: string | null;
  video: VideoUploadView["video"];
};

export const isVideoFile = (f: File) => f.type.startsWith("video/") || (!f.type && /\.(mp4|mov|m4v|webm|mkv)$/i.test(f.name));

const OFFLINE = "The connection dropped. Take the video off and add it again.";

/** How long it is, in ms, or null if this browser can't tell. Many can't open what an iPhone films. */
function measure(url: string): Promise<number | null> {
  return new Promise((done) => {
    const v = document.createElement("video");
    const answer = (ms: number | null) => {
      clearTimeout(timer);
      v.removeAttribute("src");
      done(ms);
    };
    const timer = setTimeout(answer, 3000, null);
    v.preload = "metadata";
    v.muted = true;
    v.onloadedmetadata = () => answer(Number.isFinite(v.duration) ? v.duration * 1000 : null);
    v.onerror = () => answer(null);
    v.src = url;
  });
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init);
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.error ?? "Something went wrong on our side. Please try again.");
  return body;
}

/** Something the server said, as opposed to not reaching it. There's no point in asking again. */
class Refused extends Error {}

/** One piece. XMLHttpRequest, because fetch can't say how much has been sent. */
function sendPiece(id: string, from: number, piece: Blob, onSent: (bytes: number) => void, signal: AbortSignal): Promise<{ received: number }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", `/api/videos/${id}?from=${from}`);
    // Longer than a slow phone needs for one piece. Without it, a dead connection can hang for good.
    xhr.timeout = 90_000;
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.responseType = "json";
    xhr.upload.onprogress = (e) => onSent(e.loaded);
    xhr.onload = () => (xhr.status === 200 ? resolve(xhr.response) : reject(xhr.response?.error ? new Refused(xhr.response.error) : new Error(OFFLINE)));
    xhr.onerror = xhr.ontimeout = () => reject(new Error(OFFLINE));
    signal.addEventListener("abort", () => xhr.abort());
    xhr.send(piece);
  });
}

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
/** About a minute and a half of trying: long enough for a tunnel. */
const TRIES = 20;

/** The whole file, picking up where it was after the connection drops. */
async function send(id: string, file: File, onProgress: (percent: number) => void, signal: AbortSignal): Promise<void> {
  let from = 0;
  let misses = 0;
  while (from < file.size && !signal.aborted) {
    try {
      const { received } = await sendPiece(id, from, file.slice(from, from + LIMITS.videoPieceBytes), (sent) => onProgress(Math.floor(((from + sent) / file.size) * 100)), signal);
      from = received;
      misses = 0;
    } catch (err) {
      if (err instanceof Refused || ++misses > TRIES) throw err;
      await wait(Math.min(5000, 500 * misses));
    }
  }
}

/** Sends a video and follows it until it's ready to post. */
export function useVideoUpload() {
  const [draft, setDraft] = useState<VideoDraft | null>(null);
  const job = useRef<{ stop: AbortController; id: string | null; localUrl: string } | null>(null);

  /** `keep` once it's in a post. Otherwise ours is thrown away too. */
  function clear(keep = false) {
    const j = job.current;
    job.current = null;
    setDraft(null);
    if (!j) return;
    j.stop.abort();
    URL.revokeObjectURL(j.localUrl);
    if (j.id && !keep) void fetch(`/api/videos/${j.id}`, { method: "DELETE", keepalive: true }).catch(() => {});
  }
  const latest = useRef(clear);
  useEffect(() => {
    latest.current = clear;
  });
  useEffect(() => () => latest.current(), []);

  async function add(file: File) {
    clear();
    const mine = { stop: new AbortController(), id: null as string | null, localUrl: URL.createObjectURL(file) };
    job.current = mine;
    const { signal } = mine.stop;
    const show = (change: Partial<VideoDraft>) => {
      if (!signal.aborted) setDraft((d) => d && { ...d, ...change });
    };
    setDraft({ id: null, localUrl: mine.localUrl, phase: "sending", progress: 0, ahead: 0, problem: null, video: null });
    try {
      if (file.size > LIMITS.videoBytes) throw new Error(`Videos can be up to ${LIMITS.videoBytes / 1024 / 1024} MB. This one is ${Math.ceil(file.size / 1024 / 1024)} MB.`);
      const ms = await measure(mine.localUrl);
      if (ms && ms > LIMITS.videoSeconds * 1000 + 600) throw new Error(`Videos can be up to ${LIMITS.videoSeconds} seconds. This one is ${clock(ms)}.`);
      if (signal.aborted) return;

      const { id } = await api<{ id: string }>("/api/videos", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bytes: file.size }) });
      mine.id = id;
      // Taken off while we were asking.
      if (signal.aborted) return void fetch(`/api/videos/${id}`, { method: "DELETE" }).catch(() => {});
      show({ id });

      await send(id, file, (progress) => show({ progress }), signal);
      for (let misses = 0; !signal.aborted; ) {
        try {
          const { state: phase, progress, ahead, problem, video } = await api<VideoUploadView>(`/api/videos/${id}`, { signal });
          show({ phase, progress, ahead, problem, video });
          if (phase !== "converting") return;
          misses = 0;
        } catch (err) {
          if (++misses > TRIES) throw err;
        }
        await wait(800);
      }
    } catch (err) {
      show({ phase: "failed", problem: (err as Error).message });
    }
  }

  return { draft, add, clear };
}
