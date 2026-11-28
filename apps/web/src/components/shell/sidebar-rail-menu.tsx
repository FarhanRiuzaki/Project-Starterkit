"use client";

import { type ReactElement, type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { markNavigation } from "./arrival-focus";
import { cn } from "@starterkit/ui/lib/cn";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@starterkit/ui/ui/dropdown-menu";
import { Icon } from "@starterkit/ui/ui/icon";
import { ChevronRightIcon } from "@starterkit/ui/ui/icons";
import { Tooltip, TooltipContent, TooltipTrigger } from "@starterkit/ui/ui/tooltip";
import type { NavChild, NavItem } from "@/lib/shared/nav";
import { NavGlyph } from "./nav-icon";

/**
 * The rail's label state. Radix dismisses a tooltip for several causes; one of them, a scroll of an ancestor of its
 * trigger, also fires when Tab focuses an item past the rail's edge and the rail scrolls to it, which would take the
 * only visible name from the item a keyboard user just reached. So that cause alone is told apart: this hook's own
 * capture listener on window, added when the item mounts and so before the one Radix adds when the label opens, marks a
 * scroll being dispatched, and a dismissal during it is ignored while the trigger holds keyboard focus. Every other
 * cause closes the label as Radix decides: a pointer press or click on the trigger, the pointer leaving, blur, Escape,
 * another label opening. `ref` is the trigger's; `setOpen` sets the state directly (the menu's own rules).
 */
export function useRailTip(ref: RefObject<HTMLElement | null>) {
  const [open, setOpen] = useState(false);
  const scrolling = useRef(false);
  useEffect(() => {
    // Cleared on the next task: Radix's scroll listener runs later in the same dispatch.
    const onScroll = () => { scrolling.current = true; setTimeout(() => { scrolling.current = false; }); };
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => window.removeEventListener("scroll", onScroll, { capture: true });
  }, []);
  const onOpenChange = useCallback((next: boolean) => {
    const el = ref.current;
    const scrolledUnderFocus = scrolling.current && !!el && document.activeElement === el && el.matches(":focus-visible");
    setOpen((was) => next || (was && scrolledUnderFocus));
  }, [ref]);
  return { open, setOpen, onOpenChange };
}

/** A rail item's label on hover and focus (`useRailTip`); `className` hides it where the item shows its text. */
export function RailTooltip({ children, label, className }: { children: ReactElement; label: ReactNode; className?: string }) {
  const ref = useRef<HTMLButtonElement>(null);
  const tip = useRailTip(ref);
  return (
    <Tooltip open={tip.open} onOpenChange={tip.onOpenChange}>
      <TooltipTrigger ref={ref} asChild>{children}</TooltipTrigger>
      <TooltipContent side="right" className={className}>{label}</TooltipContent>
    </Tooltip>
  );
}

/** Icon-rail view picker: a standard label tooltip, then the shared menu on click, tap or keyboard open. */
export function SidebarRailMenu({ item, active, child, collapsed }: { item: NavItem; active: boolean; child: NavChild | null; collapsed: boolean }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const tip = useRailTip(trigger);
  const quiet = useRef(false);
  const outside = useRef(false);
  // CSS decides the breakpoint. Close a flyout when its rail trigger becomes hidden on expansion/resize.
  useEffect(() => {
    if (!open || !trigger.current) return;
    const el = trigger.current;
    const observer = new ResizeObserver(() => { if (!el.getClientRects().length) setOpen(false); });
    observer.observe(el);
    return () => observer.disconnect();
  }, [open]);
  return (
    <DropdownMenu modal={false} open={open} onOpenChange={value => { setOpen(value); tip.setOpen(false); if (!value) quiet.current = !outside.current; outside.current = false; }}>
      <Tooltip open={tip.open} onOpenChange={value => tip.onOpenChange(value && !open && !quiet.current)}>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <button ref={trigger} type="button" aria-label={item.label}
              onBlur={() => { quiet.current = false; }} onPointerLeave={() => { quiet.current = false; }}
              className={cn("relative mx-auto flex size-9 cursor-pointer items-center justify-center rounded-md border text-fg-2 transition-colors duration-(--dur-fast)",
                !collapsed && "xl:hidden", active ? "border-line bg-raised text-fg" : "border-transparent hover:bg-tray hover:text-fg")}>
              <NavGlyph icon={item.icon} className="size-4 shrink-0" />
              <Icon icon={ChevronRightIcon} className="absolute right-0.5 size-2.5 text-fg-3" />
            </button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="right">{item.label}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent side="right" align="start" sideOffset={8}
        onInteractOutside={() => { outside.current = true; }} className="w-52">
        <DropdownMenuLabel>{item.label}</DropdownMenuLabel>
        {item.children?.map(view => (
          <DropdownMenuItem key={view.href} asChild>
            <Link href={view.href} onNavigate={() => markNavigation(view.href)} aria-current={view === child ? "page" : undefined} className={cn(view === child && "bg-tray text-fg")}>
              <NavGlyph icon={view.icon} className="size-4" />{view.label}
            </Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
