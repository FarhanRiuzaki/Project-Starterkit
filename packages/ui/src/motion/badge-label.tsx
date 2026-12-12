"use client";

import type { ReactNode } from "react";
import { useMotionLayer } from "./layer";
import { usePrefersReducedMotion } from "./reduced-motion";
import { useChangeKey } from "./use-change-key";

/** Numbers update in place; a different label slides in. The current accessible label never has an exiting copy. */
export function BadgeLabel({ children, live = false }: { children: ReactNode; live?: boolean }) {
  const labelKey = typeof children === "string" ? children.replace(/\d+/g, "#") : "label";
  const change = useChangeKey(labelKey);
  const kit = useMotionLayer();
  const reduced = usePrefersReducedMotion();
  return <span className="relative inline-grid min-w-0 overflow-hidden align-middle" {...(live ? { role: "status", "aria-live": "polite", "aria-atomic": true } as const : {})}>
      {kit ? <kit.BadgeLabel labelKey={labelKey} reduced={reduced}>{children}</kit.BadgeLabel>
        : <span key={change} className={change ? "animate-swap" : undefined}>{children}</span>}
  </span>;
}
