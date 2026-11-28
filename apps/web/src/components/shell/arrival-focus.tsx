"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

/** How long a route change waits for its page heading (the backend client's own limit) before it leaves focus alone. */
const WAIT_MS = 10_000;

/** A route change this app's own code asked for (palette, "G <letter>"): where to, and what had focus then. */
let asked: { to: string; from: Element | null } | null = null;
/** The address a Back/Forward went to: that route change keeps the browser's restored scroll and focus. */
let traversed: string | null = null;

/**
 * For code that calls `router.push` itself, once the push is accepted (after `leaveHeld`): the route change to `to`
 * may then move focus off what had it (a sidebar link focused when "G U" was pressed). Used only by the commit to
 * that pathname; any other commit drops it. Links need none (mayMove reads the focused link's own address).
 */
export function markNavigation(to: string): void {
  asked = { to: new URL(to, location.href).pathname, from: document.activeElement };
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
 * Focus moves only if nobody put it somewhere else meanwhile, decided as the route commits from what has focus: the
 * body (the palette closed, a link that went with the old page), the leaving page, the link the user followed (its own
 * address is the route that committed), or what had focus when this route was asked for in code (`from`). Any other
 * control (a link elsewhere the user tabbed to while the page loaded, a field the new page focused) keeps it.
 */
export function mayMove(active: Element | null, pathname: string, from: Element | null = null): boolean {
  if (!active || active === document.body || active === from || active.closest("[inert]")) return true;
  const href = active instanceof HTMLAnchorElement ? active.getAttribute("href") : null;
  return href != null && new URL(href, location.href).pathname === pathname;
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
    const onPop = () => { traversed = location.href; };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  useEffect(() => {
    if (shown.current === pathname) return;
    shown.current = pathname;
    const from = asked?.to === pathname ? asked.from : null;
    asked = null;
    const back = traversed === location.href;
    traversed = null;
    if (back) return;
    const until = performance.now() + WAIT_MS;
    let frame = requestAnimationFrame(function look() {
      const target = arrivalTarget();
      if (target) { if (mayMove(document.activeElement, pathname, from)) target.focus(); return; }
      if (performance.now() < until) frame = requestAnimationFrame(look);
    });
    return () => cancelAnimationFrame(frame);
  }, [pathname]);
  return null;
}
