"use client";

import { useState, useTransition } from "react";
import { Check } from "lucide-react";
import { setGoingAction } from "@/app/actions/events";

export function GoingButton({ postId, going }: { postId: string; going: boolean }) {
  const [pending, startTransition] = useTransition();
  // What you just pressed, until the page catches up. Rows loaded by scrolling never do, so there it's what we go by.
  const [pressed, setPressed] = useState<{ over: boolean; on: boolean } | null>(null);
  const on = pressed && pressed.over === going ? pressed.on : going;
  return (
    <button
      type="button"
      aria-pressed={on}
      disabled={pending}
      className={`${on ? "btn-outline" : "btn-primary"} h-9 px-4 text-sm`}
      onClick={() => {
        setPressed({ over: going, on: !on });
        startTransition(async () => {
          const res = await setGoingAction(postId, !on).catch(() => ({ ok: false as const, error: "That didn't go through. Check your connection and try again." }));
          if (res.ok) return;
          setPressed({ over: going, on });
          alert(res.error);
        });
      }}
    >
      {on ? (
        <>
          <Check size={16} /> Going
        </>
      ) : (
        "I’m going"
      )}
    </button>
  );
}
