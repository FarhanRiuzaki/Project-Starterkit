"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

/** The open guard's hold on a navigation made in code, or null (one guarded form on screen at a time). */
let holder: ((href: string, from?: () => HTMLElement | null) => void) | null = null;
/** Sets the hold on navigations made in code; the returned function releases it (if it is still this one). */
export function holdLeaving(fn: (href: string, from?: () => HTMLElement | null) => void): () => void {
  holder = fn;
  return () => { if (holder === fn) holder = null; };
}
/**
 * A navigation made in code (the page search, the G shortcuts, the space switcher) asks here first: true when a form
 * with unsaved edits holds it (its Leave question opens), false to go ahead. `from`: where Stay returns focus, asked
 * when Stay closes the question, when that is not what has focus now (the page search: its input goes away with it,
 * and its opener may be hidden by then).
 */
export function leaveHeld(href: string, from?: () => HTMLElement | null): boolean {
  if (!holder) return false;
  holder(href, from);
  return true;
}

/**
 * Unsaved changes: while `dirty`, the browser asks before a reload or closing the tab (beforeunload), and a click on
 * an in-app link, or a navigation made in code through `leaveHeld`, is held: `leaving` is where it pointed, for the
 * screen's ConfirmActionDialog; `leave()` goes there, `stay()` closes the question. Limit: Back/Forward isn't held.
 */
export function useLeaveGuard(dirty: boolean): { leaving: string | null; stay: () => void; leave: () => void; restoreFocus: () => void } {
  const router = useRouter();
  const [leaving, setLeaving] = useState<string | null>(null);
  const opener = useRef<(() => HTMLElement | null) | null>(null);
  useEffect(() => {
    if (!dirty) return;
    const unload = (e: BeforeUnloadEvent) => e.preventDefault();
    // Capture phase on the document: runs before Next's Link handler (React listens on the root, below the document).
    const click = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]");
      if (!(a instanceof HTMLAnchorElement) || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin || (url.pathname === window.location.pathname && url.search === window.location.search)) return;
      e.preventDefault();
      e.stopPropagation();
      opener.current = () => a;
      setLeaving(url.pathname + url.search + url.hash);
    };
    window.addEventListener("beforeunload", unload);
    document.addEventListener("click", click, true);
    const release = holdLeaving((href, from) => {
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      opener.current = from ?? (() => active);
      setLeaving(href);
    });
    return () => {
      window.removeEventListener("beforeunload", unload);
      document.removeEventListener("click", click, true);
      release();
    };
  }, [dirty]);
  return {
    leaving,
    stay: () => setLeaving(null),
    // After Stay: the opener. After Leave nothing (`leave` drops it): the route change puts focus on the new page (ArrivalFocus).
    restoreFocus: () => { const o = opener.current?.(); if (o?.isConnected) o.focus({ preventScroll: true }); },
    leave: () => { const to = leaving; opener.current = null; setLeaving(null); if (to) router.push(to); },
  };
}
