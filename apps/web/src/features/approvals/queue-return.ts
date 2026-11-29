"use client";

// Return to the queue (D4): opening a request from the queue remembers where it was (its URL with filters and page,
// the scroll, the row and the rows after it, per tab); leaving that request back to the queue restores filters, page
// and scroll, and puts focus on the same row if it is still there, else the next one, else the page heading. A page
// past the end is moved to the last one by useTableQuery. Browser Back keeps the browser's own scroll: only focus.
// The way back belongs to the request that was opened and the queue address it was opened from: it is armed when the
// request page is left for that queue (a link to it, Back to it, the return after a decision), used up on the next
// arrival there however long that takes, and dropped when the request page is left for anywhere else.
import { usePathname } from "next/navigation";
import { type MouseEvent, type RefObject, useContext, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { PagePresence } from "@starterkit/ui/motion";

const KEY = "approvals:return";

export type QueueReturn = {
  /** The queue's pathname + search when the request was opened. */
  url: string; view: string; requestId: string; rowId: string; ids: string[]; scrollY: number;
  /** Set when the request page is left for this queue: `back` = through the browser's Back. */
  leaving?: boolean; back?: boolean;
};

function read(): QueueReturn | null {
  try { return JSON.parse(sessionStorage.getItem(KEY) ?? "null") as QueueReturn | null; } catch { return null; }
}
function write(r: QueueReturn | null) {
  try { if (r) sessionStorage.setItem(KEY, JSON.stringify(r)); else sessionStorage.removeItem(KEY); } catch { /* storage off: no return */ }
}

/** The URL without its page: a page that was moved to the last one still matches. */
export const sameQueue = (a: string, b: string) => {
  const strip = (u: string) => { const x = new URL(u, "http://q"); x.searchParams.delete("page"); x.searchParams.sort(); return `${x.pathname}?${x.searchParams}`; };
  return strip(a) === strip(b);
};

/**
 * Which row gets focus back: the same row if it is still listed, else the first of the rows after it that is, else
 * (on the same page) the row now at its place, one that moved up from the next page; else none (the heading). On
 * another page (the old one was past the end) the rows at its place were before it, so none of them.
 */
export function focusTarget(r: Pick<QueueReturn, "rowId" | "ids">, now: readonly string[], samePage = true): string | null {
  if (now.includes(r.rowId)) return r.rowId;
  const at = r.ids.indexOf(r.rowId);
  return r.ids.slice(at + 1).find((id) => now.includes(id)) ?? (samePage ? now[Math.max(at, 0)] : undefined) ?? null;
}

/** The queue's click handler (capture): a plain click on a link to a request in a row remembers the way back. */
export function rememberOpen(e: MouseEvent<HTMLElement>, view: string) {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const a = (e.target as HTMLElement).closest<HTMLAnchorElement>("a[href]");
  const tr = a?.closest<HTMLElement>("tr[data-key]");
  const m = a && new URL(a.href).pathname.match(/^\/approvals\/([^/]+)$/);
  if (!tr || !m) return;
  const ids = [...(tr.parentElement?.querySelectorAll<HTMLElement>(":scope > tr[data-key]") ?? [])].map((x) => x.dataset.key!);
  write({ url: location.pathname + location.search, view, requestId: decodeURIComponent(m[1]!), rowId: tr.dataset.key!, ids, scrollY: window.scrollY });
}

/** The request page: the way back to the queue it was opened from, if it was. */
export function queueReturnFor(requestId: string): QueueReturn | null {
  const r = read();
  return r?.requestId === requestId ? r : null;
}

const never = () => () => {};
const rawRead = () => { try { return sessionStorage.getItem(KEY); } catch { return null; } };
/** queueReturnFor as a hook: null on the server and the first render, so the server HTML matches. */
export function useQueueReturnFor(requestId: string): QueueReturn | null {
  const raw = useSyncExternalStore(never, rawRead, () => null);
  return useMemo(() => {
    try { const r = JSON.parse(raw ?? "null") as QueueReturn | null; return r?.requestId === requestId ? r : null; } catch { return null; }
  }, [raw, requestId]);
}

/** The request page is left for its queue (`back`: through the browser's Back): arms the way back and gives it. */
export function leave(requestId: string, back = false): QueueReturn | null {
  const r = queueReturnFor(requestId);
  if (r) write({ ...r, leaving: true, back });
  return r;
}

/** Leaving the request page for `to`: armed when it is the queue it was opened from, else dropped. */
function leaveFor(requestId: string, to: string, back = false) {
  const r = queueReturnFor(requestId);
  if (!r) return;
  if (sameQueue(r.url, to)) leave(requestId, back); else write(null);
}

/**
 * On the request page: arms or drops the way back as the navigation starts (a link, Back), not when the page
 * unmounts: the page transition keeps it on screen while the queue already mounts. Cleanup also checks the actual
 * destination: Next's earlier popstate listener can unmount this page before our listener gets the same event.
 */
export function useLeaveMark(requestId: string) {
  // Back is valid as soon as the request commits; a passive effect can subscribe after that first interaction.
  useLayoutEffect(() => {
    // popstate comes after the address changed: it is where Back went
    const onPop = () => leaveFor(requestId, location.pathname + location.search, true);
    const onClick = (e: globalThis.MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.<HTMLAnchorElement>("a[href]");
      if (!a || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const to = new URL(a.href);
      if (to.origin === location.origin) leaveFor(requestId, to.pathname + to.search);
    };
    window.addEventListener("popstate", onPop);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("popstate", onPop);
      document.removeEventListener("click", onClick, true);
      // Next can commit Back (and run this cleanup) before onPop. Preserve and arm that return rather than drop it.
      const r = queueReturnFor(requestId), here = location.pathname + location.search;
      if (!r || location.pathname === `/approvals/${requestId}`) return;
      if (sameQueue(r.url, here)) { if (!r.leaving) leave(requestId, true); }
      else write(null);
    };
  }, [requestId]);
}

/**
 * On the queue: once its rows have settled after arriving back from a request, restore the scroll (not after Back,
 * which keeps the browser's) and the focus. Runs once per visit of the queue.
 */
export function useQueueReturn(settled: boolean, rows: readonly { id: string }[], root: RefObject<HTMLElement | null>) {
  const done = useRef(false);
  // the queue can stay mounted behind the request page (the page transition), so "once" is once per visit
  const present = useContext(PagePresence);
  const onQueue = usePathname() === "/approvals" && present;
  useLayoutEffect(() => {
    if (!onQueue) { done.current = false; return; }
    if (done.current || !settled || !root.current) return;
    // next task: React renders a Back navigation inside Next's popstate listener, before the request page's listener
    // has marked it left
    let frame: number | undefined;
    const timer = setTimeout(() => {
      const r = read(), here = location.pathname + location.search;
      if (!r?.leaving || !sameQueue(r.url, here) || !root.current) { done.current = true; return; }
      const page = (u: string) => new URL(u, "http://q").searchParams.get("page") ?? "1";
      const id = focusTarget(r, rows.map((x) => x.id), page(r.url) === page(here));
      // within the queue: the request page may still be on screen during the transition
      // the transition keeps the queue invisible (not focusable) until the old page lets go: try each frame, 2 s at most
      let frames = 120;
      const tryFocus = () => {
        // The data can settle before DataTable's minimum skeleton duration ends. Wait for the expected row's DOM;
        // the heading is a fallback only when the settled data says no row remains.
        const row = id ? root.current?.querySelector<HTMLElement>(`tr[data-key="${CSS.escape(id)}"] a[href]`) : null;
        const target = id ? row : root.current?.querySelector<HTMLElement>("[data-slot=page-header] h1");
        if (target && !r.back) window.scrollTo({ top: r.scrollY, behavior: "instant" });
        target?.focus({ preventScroll: r.back || !row });
        if (target && document.activeElement === target) { write(null); done.current = true; }
        else if (--frames > 0) frame = requestAnimationFrame(tryFocus);
      };
      tryFocus();
    });
    // A new visit or result cancels the old attempt; do not consume its return before focus has actually landed.
    return () => { clearTimeout(timer); if (frame !== undefined) cancelAnimationFrame(frame); };
  }, [onQueue, settled, rows, root]);
}
