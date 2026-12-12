"use client";

import { type ComponentProps, type ReactNode, type RefObject, useRef } from "react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { Button } from "../ui/button";
import { Icon } from "../ui/icon";
import { SidebarExpandIcon, CloseIcon } from "../ui/icons";
import { DialogClose, DialogContent, DialogDescription, DialogTitle } from "../ui/dialog";
import { CountBadge } from "./badges";
import { InFilterSheet } from "./filter-sheet";
import { ChunkBoundary } from "./chunk-boundary";
import { FilterGroupRenderer } from "./filter-group";
import { FilterChecksContent, FilterGroupContent } from "./filter-group-content";
import { FilterMenuFrame } from "./filter-menu";
const GROUP_RENDERER = { Group: FilterGroupContent, Checks: FilterChecksContent };
export function Root(props: ComponentProps<typeof DialogPrimitive.Root>) { return <DialogPrimitive.Root {...props} />; }
export function Trigger(props: ComponentProps<typeof DialogPrimitive.Trigger>) { return <DialogPrimitive.Trigger data-slot="filter-panel-trigger" {...props} />; }

export function FilterPanelContent({ top, scrollDismissedRef, active, open, phone, focusIdRef, description, clear, canClear, children, onSubmit, restoreFocus }: {
  top: number;
  scrollDismissedRef: RefObject<boolean>;
  active: number; open: boolean; phone: boolean; focusIdRef: RefObject<string | null>; description: string; clear: () => void; canClear: boolean; children: ReactNode;
  onSubmit: ComponentProps<"form">["onSubmit"]; restoreFocus: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const restore = useRef(true);
  return <DialogContent showCloseButton={false} data-slot="floating-filters" aria-modal={phone || undefined} style={phone ? undefined : { top, maxHeight: `calc(100dvh - ${top}px - 1rem)` }}
    // as tall as its fields (owner, 21 Nov: one search field filled the whole height), at most down to 1 rem above the
    // window's bottom; the fields scroll inside past that
    className="grid-rows-[minmax(0,1fr)] bg-tray p-1 md:right-4 md:bottom-auto md:left-auto md:h-auto md:w-80 md:max-w-80 md:translate-x-0 md:translate-y-0"
    onOpenAutoFocus={e => { e.preventDefault(); scrollDismissedRef.current = false; restore.current = true; const target = focusIdRef.current ? document.getElementById(focusIdRef.current) : null; (target ?? heading.current)?.focus({ preventScroll: true }); focusIdRef.current = null; }}
    onPointerDownOutside={() => { if (!phone) restore.current = false; }}
    onFocusOutside={() => { if (!phone) restore.current = false; }}
    onEscapeKeyDown={() => { restore.current = true; }}
    onCloseAutoFocus={e => { e.preventDefault(); if (!open && restore.current && !scrollDismissedRef.current) restoreFocus(); }}>
    <form onSubmit={onSubmit} className="flex min-h-0 flex-col overflow-hidden">
      <FilterMenuFrame header={<div className="flex shrink-0 items-center gap-2 px-4 pt-3 pb-1">
        <DialogTitle ref={heading} tabIndex={-1} className="text-body font-semibold outline-none">Filters</DialogTitle>
        {active > 0 && <CountBadge className="bg-action text-action-fg">{active}</CountBadge>}
        <Button type="button" variant="ghost" size="sm" className="ml-auto text-fg-2" data-filter-clear disabled={!canClear} title={!canClear ? "No filters to clear" : undefined} onClick={clear}>Clear all</Button>
        <DialogClose asChild><Button type="button" size="icon" variant="ghost" data-filter-collapse aria-label={phone ? "Close filters" : "Collapse filters"} onClick={() => { restore.current = true; }}><Icon icon={phone ? CloseIcon : SidebarExpandIcon} /></Button></DialogClose>
      </div>}>
      <DialogDescription className="sr-only">{description}</DialogDescription>
      <InFilterSheet.Provider value><FilterGroupRenderer.Provider value={GROUP_RENDERER}>
        <ChunkBoundary>{children}</ChunkBoundary>
      </FilterGroupRenderer.Provider></InFilterSheet.Provider>
      </FilterMenuFrame>
    </form>
  </DialogContent>;
}
