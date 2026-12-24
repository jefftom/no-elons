"use client";

/**
 * Like / repost / bookmark state for this browser tab.
 *
 * The same post shows up in several places (Home, its own page, the photo
 * viewer) and Back restores a cached render, so component state alone forgets
 * what you just did. Your own toggles live here instead; everything else (the
 * counts, other people's activity) always comes from the server.
 *
 * Entries are keyed by viewer, so switching accounts never leaks one person's
 * private likes into another's session.
 */
import { useRouter } from "next/navigation";
import { useCallback, useSyncExternalStore } from "react";
import { toggleBookmarkAction, toggleLikeAction, toggleRepostAction } from "@/app/actions/posts";
import { ToggleStore, countWithToggle, type ToggleKind, type Toggles } from "@/lib/toggle-store";

const store = new ToggleStore();

const ACTIONS: Record<ToggleKind, (postId: string, on: boolean) => Promise<{ ok: boolean; error?: string }>> = {
  liked: toggleLikeAction,
  reposted: toggleRepostAction,
  bookmarked: toggleBookmarkAction,
};

const NONE: Toggles = { liked: false, reposted: false, bookmarked: false };

export type TogglePost = {
  postId: string;
  /** Null when signed out. */
  viewerId: string | null;
  viewerState: Toggles | null;
  counts: { likes: number; reposts: number };
};

export function usePostToggles({ postId, viewerId, viewerState, counts }: TogglePost) {
  const router = useRouter();
  const key = `${viewerId}:${postId}`;
  const mine = useSyncExternalStore(
    store.subscribe,
    () => store.get(key),
    () => undefined,
  );
  const server = viewerState ?? NONE;
  const now: Toggles = viewerId ? { ...server, ...mine } : NONE;

  /** False (and off to the login page) when signed out. */
  const requireSignIn = useCallback(() => {
    if (viewerId) return true;
    router.push(`/login?next=${encodeURIComponent(`/p/${postId}`)}`);
    return false;
  }, [router, viewerId, postId]);

  async function set(kind: ToggleKind, on: boolean) {
    if (!requireSignIn() || now[kind] === on) return;
    store.want(key, kind, on);
    let error: string | undefined;
    try {
      const res = await ACTIONS[kind](postId, on);
      if (res.ok) return store.settle(key, kind, on);
      error = res.error;
    } catch {
      error = "That didn't go through. Check your connection and try again.";
    }
    store.fail(key, kind, on);
    if (error) alert(error);
  }

  return {
    ...now,
    likes: countWithToggle(counts.likes, server.liked, now.liked),
    reposts: countWithToggle(counts.reposts, server.reposted, now.reposted),
    set,
    requireSignIn,
  };
}
