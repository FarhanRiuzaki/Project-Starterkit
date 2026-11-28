"use client";

import { usePathname } from "next/navigation";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from "react";
import { cn } from "../lib/cn";
import { armPageSwap, type PageSwapState } from "./gate";
import { useMotionLayer } from "./layer";
import { usePrefersReducedMotion } from "./reduced-motion";
import { DUR } from "./tokens";

const Swapping = createContext(false);
type Hold = (shape: ReactNode, until: number) => void;
const HoldContext = createContext<Hold>(() => undefined);

/**
 * For a route loading shape (`loading.tsx`): Next drops it the moment the page is ready, so a shape that was on screen
 * calls this as it goes, with itself and the time it may leave (the end of LOADING.minVisible). Before then
 * PageTransition keeps it over the page, which waits hidden underneath; from then (or at once, if that time is past) it
 * fades out over the page fading in. Never a cut from shape to page, and no flash at route level either.
 */
export const useHoldShape = (): Hold => useContext(HoldContext);

/**
 * Page enter (spec §7.2), mounted by `app/(main)/template.tsx`, which Next re-creates per route segment (never on
 * search-param changes; the shell never animates). Default: a CSS animation (`animate-page-enter`: opacity 0 → 1 +
 * y 6 → 0 over --dur-page, reduced motion opacity only) that runs without waiting for JavaScript, so server HTML is
 * never stuck hidden. Once `PageTransitionRoot` has switched to the Framer crossfade it owns the enter and this
 * wrapper drops its CSS animation. It also holds a route loading shape for its minimum time (useHoldShape); the page
 * then crossfades in under it: the shape fades out over the page's fade-in, so the region never shows neither. The
 * shape lies over the page out of flow: the page already stands where it ends, so nothing below moves when the shape,
 * taller or shorter, goes.
 * `data-page` marks the page's box, `data-held` the held shape (a route loading shape copies what's on screen).
 */
export function PageTransition({ children, className }: { children: ReactNode; className?: string }) {
  const swapping = useContext(Swapping);
  const [held, setHeld] = useState<{ shape: ReactNode; until: number } | null>(null);
  const [leaving, setLeaving] = useState<ReactNode>(null);
  const [wasHeld, setWasHeld] = useState(false);
  const hold = useCallback<Hold>((shape, until) => {
    setWasHeld(true);
    if (until > performance.now()) { setHeld({ shape, until }); setLeaving(null); } else { setHeld(null); setLeaving(shape); }
  }, []);
  useEffect(() => {
    if (!held) return;
    const t = setTimeout(() => { setLeaving(held.shape); setHeld(null); }, held.until - performance.now());
    return () => clearTimeout(t);
  }, [held]);
  useEffect(() => {
    if (!leaving) return;
    const t = setTimeout(() => setLeaving(null), DUR.fast * 1000);
    return () => clearTimeout(t);
  }, [leaving]);
  const shape = held?.shape ?? leaving;
  return (
    <HoldContext.Provider value={hold}>
      <div className={cn("relative grid min-w-0 gap-section *:col-start-1 *:row-start-1", !swapping && "animate-page-enter", className)}>
        {shape && <div data-held="" className={cn("absolute inset-x-0 top-0 min-w-0", !held && "pointer-events-none animate-reveal-out")}>{shape}</div>}
        <div data-page="" className={cn("grid min-w-0 gap-section", held ? "invisible" : wasHeld && "animate-reveal-in")}>{children}</div>
      </div>
    </HoldContext.Provider>
  );
}

/**
 * Layout-level page transitions, in `app/(main)/layout.tsx` around the page slot. Renders `children` as is until
 * the deferred Framer layer is loaded; from the first route change after that (`armPageSwap`: the page subtree is
 * replaced then anyway, so no open page remounts) it wraps them in AnimatePresence keyed by pathname, giving the
 * exit fade CSS cannot do. Blocked or late framer chunk → the CSS enter keeps working.
 */
export function PageTransitionRoot({ children }: { children: ReactNode }) {
  const kit = useMotionLayer();
  const pathname = usePathname();
  const reduced = usePrefersReducedMotion();
  const [state, setState] = useState<PageSwapState>({ loadedOn: null, armed: false });
  const next = armPageSwap(state, kit != null, pathname);
  if (next !== state) setState(next);
  const on = kit != null && next.armed;
  return (
    <Swapping.Provider value={on}>
      {on ? <kit.PageSwap routeKey={pathname} reduced={reduced}>{children}</kit.PageSwap> : children}
    </Swapping.Provider>
  );
}
