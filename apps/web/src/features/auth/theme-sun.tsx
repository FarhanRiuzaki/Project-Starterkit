"use client";

import { useTheme } from "next-themes";
import { cn } from "@starterkit/ui/lib/cn";

/** The radius that covers the whole viewport from (x, y): the night (or the day) reaches every corner. */
export function sweepRadius(x: number, y: number, w: number, h: number): number {
  return Math.ceil(Math.hypot(Math.max(x, w - x), Math.max(y, h - y)));
}

/**
 * Day to night, or night to day, spreading from the sun at (x, y) in viewport pixels: a same-document view transition
 * whose new view grows as a circle from there (`.theme-sweep` in globals.css). Without view transitions, or with
 * reduced motion, the theme switches at once.
 */
function sweepTheme(to: "light" | "dark", setTheme: (t: string) => void, x: number, y: number) {
  const root = document.documentElement;
  const apply = () => {
    // next-themes applies the class in an effect; set it here too so the new view is captured in the new theme.
    root.classList.toggle("dark", to === "dark");
    root.style.colorScheme = to;
    setTheme(to);
  };
  if (!document.startViewTransition || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    apply();
    return;
  }
  root.style.setProperty("--sweep-x", `${x}px`);
  root.style.setProperty("--sweep-y", `${y}px`);
  root.style.setProperty("--sweep-r", `${sweepRadius(x, y, window.innerWidth, window.innerHeight)}px`);
  root.classList.add("theme-sweep");
  const done = () => root.classList.remove("theme-sweep");
  document.startViewTransition(apply).finished.then(done, done);
}

/** A round button over a sun (the logo's, or the scene's): pressing it switches between day and night. */
export function ThemeSun({ className, style, focusable = true }: { className?: string; style?: React.CSSProperties; focusable?: boolean }) {
  const { resolvedTheme, setTheme } = useTheme();
  const to = resolvedTheme === "dark" ? "light" : "dark";
  return (
    <button type="button" aria-label={to === "dark" ? "Switch to dark theme" : "Switch to light theme"} tabIndex={focusable ? undefined : -1}
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        sweepTheme(to, setTheme, r.left + r.width / 2, r.top + r.height / 2);
      }}
      style={style}
      className={cn("size-11 -translate-1/2 cursor-pointer rounded-full outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-primary", className)} />
  );
}
