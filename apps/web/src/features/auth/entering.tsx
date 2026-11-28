"use client";

import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { useDelayedFlag } from "@starterkit/ui/motion";
import { SunnyGoMark } from "@/components/brand";

/** A step that stays on the sign-in pages (the one-time code) is a client navigation; the app itself is a document load. */
export function entersApp(next: string): boolean {
  return !/^\/login(?:[/?#]|$)/.test(next);
}

/**
 * Leaving sign-in for the app. A client navigation would show the destination's loading shape and then its data;
 * a document load keeps this page painted until the next one paints, and that one arrives filled (server-prefetched,
 * AGENTS.md §8 "No flicker"). Meanwhile `EnteringScreen` covers the form.
 */
export function useEnter() {
  const router = useRouter();
  const [entering, setEntering] = useState(false);
  // Back from the app restores this page from the back-forward cache: drop the screen.
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => { if (e.persisted) setEntering(false); };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);
  const enter = useCallback((next: string) => {
    if (!entersApp(next)) {
      router.replace(next);
      router.refresh();
      return;
    }
    setEntering(true);
    window.location.assign(next);
  }, [router]);
  return { entering, enter };
}

/** The sign-in pages' hand-over to the app: the mark and one line over the whole page, after the loading delay. */
export function EnteringScreen({ on }: { on: boolean }) {
  const shown = useDelayedFlag(on);
  if (!shown) return null;
  return createPortal(
    <div role="status" className="fixed inset-0 z-50 grid place-items-center bg-sheet transition-opacity duration-(--dur-enter) starting:opacity-0">
      <div className="grid justify-items-center gap-4">
        <span aria-hidden="true" className="contents"><SunnyGoMark className="size-12 motion-safe:animate-pulse" /></span>
        <p className="text-body text-fg-2">Signing you in…</p>
      </div>
    </div>,
    document.body,
  );
}
