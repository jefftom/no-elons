"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { firstLink } from "@/lib/links";
import type { LinkView } from "@/server/views";

/** Long enough that typing an address out by hand doesn't look up every half of it. */
const PAUSE_MS = 600;

/**
 * The card for the first link in a draft. The server fetches it and will use
 * its own copy when the post goes out; all the author can do is say no.
 */
export function useLinkPreview(body: string, enabled: boolean) {
  const url = useMemo(() => (enabled ? firstLink(body) : null), [body, enabled]);
  const [found, setFound] = useState<Record<string, LinkView | null>>({});
  const [loading, setLoading] = useState<string | null>(null);
  const [dismissedUrl, setDismissedUrl] = useState<string | null>(null);

  const dismissed = url !== null && url === dismissedUrl;
  const wanted = url !== null && !dismissed && !(url in found) ? url : null;

  useEffect(() => {
    if (!wanted) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(wanted);
      let link: LinkView | null = null;
      try {
        const res = await fetch("/api/link-preview", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: wanted }),
          signal: controller.signal,
        });
        if (res.ok) link = ((await res.json()) as { link: LinkView | null }).link;
      } catch {
        if (controller.signal.aborted) return;
      }
      setFound((f) => ({ ...f, [wanted]: link }));
    }, PAUSE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [wanted]);

  const dismiss = useCallback(() => setDismissedUrl(url), [url]);
  const reset = useCallback(() => setDismissedUrl(null), []);

  return {
    link: url && !dismissed ? (found[url] ?? null) : null,
    loading: wanted !== null && loading === wanted,
    dismissed,
    dismiss,
    reset,
  };
}
