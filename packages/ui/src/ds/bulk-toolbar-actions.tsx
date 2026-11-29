"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { cn } from "../lib/cn";
import { Button } from "../ui/button";
import { ActionMenu } from "./action-menu";
import { Icon } from "../ui/icon";
import { CloseIcon } from "../ui/icons";
import type { BulkAction } from "./bulk-toolbar";

/** Measure the actual labels, including font and container changes; a fixed breakpoint cannot predict their width. */
export default function BulkActions({ actions, onClear, pending }: { actions: BulkAction[]; onClear?: () => void; pending: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const buttons = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const restoreToMenu = useRef(false);
  const [collapsed, setCollapsed] = useState(true);
  useLayoutEffect(() => {
    if (collapsed && restoreToMenu.current) {
      restoreToMenu.current = false;
      menu.current?.querySelector<HTMLButtonElement>("button")?.focus();
    }
  }, [collapsed]);
  useLayoutEffect(() => {
    const container = root.current!, natural = buttons.current!;
    const measure = () => {
      // Leave room for the scope and its checkbox; the remaining actions share the same unchanging header.
      const available = container.parentElement!.clientWidth - 24 - 192 - 8;
      const width = natural.getBoundingClientRect().width + (onClear ? 48 : 0);
      const collapse = width > available;
      if (collapse && natural.contains(document.activeElement)) restoreToMenu.current = true;
      setCollapsed(collapse);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(container.parentElement!); observer.observe(natural);
    return () => observer.disconnect();
  }, [actions, onClear]);
  return <div ref={root} data-slot="bulk-action-buttons" className="flex shrink-0 items-center gap-1">
    <div className={collapsed ? "relative w-0 overflow-hidden" : "contents"}>
      <div ref={buttons} inert={collapsed} aria-hidden={collapsed || undefined} data-slot="bulk-action-options"
        className={cn("flex w-max items-center gap-1", collapsed && "invisible absolute")}>
        {actions.map(action => <Button key={action.id} size="sm" variant={action.variant ?? "secondary"} onClick={action.onSelect}>{action.icon}{action.label}</Button>)}
      </div>
    </div>
    <div ref={menu} className={collapsed ? undefined : "hidden"}>
      <ActionMenu label="More bulk actions" unavailableReason={pending ? "Wait for the current results." : undefined}
        actions={actions.map(action => ({ ...action, destructive: action.variant === "destructive", onSelect: () => {
          // A dialog must capture the durable trigger, not the menu item that is about to unmount.
          menu.current?.querySelector<HTMLButtonElement>("button")?.focus();
          action.onSelect();
        } }))} />
    </div>
    {/* Under a coarse pointer, 12 px more before it: its 44 px touch area and the one of the 28 px button beside it (More
        bulk actions, or the last action) meet instead of overlapping, so a near miss never clears the selection. */}
    {onClear && <Button size="icon-sm" variant="ghost" aria-label="Clear selection" title="Clear selection" onClick={onClear} className="pointer-coarse:ml-3"><Icon icon={CloseIcon} /></Button>}
  </div>;
}

