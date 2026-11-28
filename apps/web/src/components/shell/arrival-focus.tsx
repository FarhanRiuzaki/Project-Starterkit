"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

/** How long a route change waits for its page heading (the backend client's own limit) before it leaves focus alone. */
const WAIT_MS = 10_000;

/** What had focus when a navigation was asked for (a link click, a palette choice, a "G <letter>" shortcut). */
let asked: { from: Element | null } | null = null;
/** The address a Back/Forward went to: that route change keeps the browser's restored scroll and focus. */
let traversed: string | null = null;

/**
 * Notes what has focus as a navigation is asked for, before the route commits: a later move (a Tab while the request
 * is still out) is then the user's, and arrival leaves it. Links are noted by ArrivalFocus itself (a click, which
 * Enter on a link fires too); code that calls `router.push` from a key or a menu calls this first.
 */
export function markNavigation(from: Element | null = document.activeElement): void {
  asked = { from };
}

/**
 * The heading a route change lands on: the page's `h1` (PageHeader renders it with tabIndex -1, so it takes focus
 * without becoming a Tab stop), never the leaving page (inert while the Framer layer fades it out), a held loading
 * shape or the frozen copy of the previous page, and only once it can take focus (a page waiting under a held shape
 * is invisible).
 */
export function arrivalTarget(): HTMLElement | null {
  for (const h of document.querySelectorAll<HTMLElement>("#content h1")) {
    if (h.closest("[inert], [aria-hidden='true'], [data-held]")) continue;
    if (h.checkVisibility && !h.checkVisibility({ visibilityProperty: true })) continue;
    return h;
  }
  return null;
}

/**
 * Focus moves only if nobody put it somewhere else since the navigation was asked for: it is still on what asked
 * (a sidebar link), on the body (the palette closed, a link that went with the old page, a "G <letter>" shortcut), or
 * inside the leaving page. A control the user tabbed to while the page loaded, or a field the new page focused,
 * keeps it.
 */
export function mayMove(active: Element | null, from: Element | null): boolean {
  return !active || active === document.body || active === from || !!active.closest("[inert]");
}

/**
 * Arrival focus (WCAG 2.4.3): after an in-app route change (palette, sidebar, shortcut, a link) the keyboard starts on
 * the new page's heading, so the next Tab goes into the page instead of back through the shell. Not on a document
 * load (the browser starts at the top), a search-param change (filters, paging keep their focus) or Back/Forward (the
 * browser restores the scroll position; Next's route announcer names the page). Next's announcer stays on for every
 * route change, so where focus does land on the heading a screen reader may hear the name twice. Mounted once by AppShell.
 */
export function ArrivalFocus() {
  const pathname = usePathname();
  const shown = useRef(pathname);
  useEffect(() => {
    const onClick = (e: MouseEvent) => { if (e.target instanceof Element && e.target.closest("a[href]")) markNavigation(); };
    const onPop = () => { traversed = location.href; };
    document.addEventListener("click", onClick, true);
    window.addEventListener("popstate", onPop);
    return () => { document.removeEventListener("click", onClick, true); window.removeEventListener("popstate", onPop); };
  }, []);
  useEffect(() => {
    if (shown.current === pathname) return;
    shown.current = pathname;
    const mark = asked;
    asked = null;
    const back = traversed === location.href;
    traversed = null;
    if (back) return;
    // No mark (a router.push from code that didn't note it): what has focus as the route commits.
    const from = mark ? mark.from : document.activeElement;
    const until = performance.now() + WAIT_MS;
    let frame = requestAnimationFrame(function look() {
      const target = arrivalTarget();
      if (target) { if (mayMove(document.activeElement, from)) target.focus(); return; }
      if (performance.now() < until) frame = requestAnimationFrame(look);
    });
    return () => cancelAnimationFrame(frame);
  }, [pathname]);
  return null;
}
