"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

/** How long a route change waits for its page heading (the backend client's own limit) before it leaves focus alone. */
const WAIT_MS = 10_000;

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
 * Focus moves only if nobody put it somewhere else meanwhile: it is still on what started the navigation (a sidebar
 * link), on the body (the palette closed, a link that went with the old page, a "G <letter>" shortcut), or inside
 * the leaving page. A field the new page focused itself, or a control the user tabbed to while it loaded, keeps it.
 */
export function mayMove(active: Element | null, from: Element | null): boolean {
  return !active || active === document.body || active === from || !!active.closest("[inert]");
}

/**
 * Arrival focus (WCAG 2.4.3): after an in-app route change (palette, sidebar, shortcut, a link, Back) the keyboard
 * starts on the new page's heading, so the next Tab goes into the page instead of back through the shell, and a
 * screen reader reads the page's name once (the heading; Next's own route announcer is hidden in the shell, globals.css).
 * Not on a document load (the browser starts at the top and reads the title) nor on a search-param change (filters,
 * paging keep their focus). Mounted once by AppShell.
 */
export function ArrivalFocus() {
  const pathname = usePathname();
  const shown = useRef(pathname);
  useEffect(() => {
    if (shown.current === pathname) return;
    shown.current = pathname;
    const from = document.activeElement;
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
