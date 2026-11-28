"use client";

import { type ReactNode, useLayoutEffect, useRef } from "react";
import { cn } from "../lib/cn";

export type BulkToolbarState = { active: boolean; pending: boolean; controls: ReactNode };

/** The normal content alone sets the height. Bulk controls replace it without reserving extra space at rest. */
export function BulkToolbar({ children, bulk, className }: { children: ReactNode; bulk: BulkToolbarState; className?: string }) {
  const root = useRef<HTMLDivElement>(null);
  const heldFocus = useRef(false);
  useLayoutEffect(() => {
    if (bulk.active || !heldFocus.current) return;
    heldFocus.current = false;
    const surface = root.current?.closest("section") ?? root.current?.parentElement;
    const controls = surface?.querySelectorAll<HTMLInputElement>('table input[type="checkbox"]:not(:disabled)');
    [...(controls ?? [])].find(control => control.getClientRects().length > 0)?.focus();
  }, [bulk.active]);
  return (
    <div ref={root} data-slot="bulk-toolbar" className={cn("relative min-w-0", bulk.active && "max-md:sticky max-md:top-(--topbar-h) max-md:z-20", className)}>
      <div inert={bulk.active} aria-hidden={bulk.active || undefined} className={cn(bulk.active && "invisible")}>{children}</div>
      <fieldset disabled={bulk.pending} inert={!bulk.active} aria-hidden={!bulk.active || undefined} role="region" aria-label="Bulk actions"
        onFocusCapture={() => { heldFocus.current = true; }}
        onBlurCapture={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node)) heldFocus.current = false; }}
        className={cn("absolute inset-0 flex min-w-0 flex-wrap content-center items-center gap-1 px-3 py-1", !bulk.active && "invisible")}>
        {bulk.controls}
      </fieldset>
    </div>
  );
}
