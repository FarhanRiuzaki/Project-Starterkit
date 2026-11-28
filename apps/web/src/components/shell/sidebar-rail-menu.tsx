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
 * The rail's label state. Radix closes a tooltip when an ancestor of its trigger scrolls, and the rail scrolls when Tab
 * focuses an item past its edge, so a keyboard user would lose the only visible name of the item they reached. An open
 * label stays while its trigger holds keyboard focus (`:focus-visible`); blur, Escape and a pointer press still close it.
 * `ref` is the trigger's; `setOpen` sets the state directly (the menu's own rules).
 */
export function useRailTip(ref: RefObject<HTMLElement | null>) {
  const [open, setOpen] = useState(false);
  const escaped = useRef(false);
  const onOpenChange = useCallback((next: boolean) => {
    const el = ref.current;
    const focused = !escaped.current && !!el && document.activeElement === el && el.matches(":focus-visible");
    escaped.current = false;
    setOpen((was) => next || (was && focused));
  }, [ref]);
  const onEscapeKeyDown = useCallback(() => { escaped.current = true; }, []);
  return { open, setOpen, onOpenChange, onEscapeKeyDown };
}

/** A rail item's label on hover and focus (`useRailTip`); `className` hides it where the item shows its text. */
export function RailTooltip({ children, label, className }: { children: ReactElement; label: ReactNode; className?: string }) {
  const ref = useRef<HTMLButtonElement>(null);
  const tip = useRailTip(ref);
  return (
    <Tooltip open={tip.open} onOpenChange={tip.onOpenChange}>
      <TooltipTrigger ref={ref} asChild>{children}</TooltipTrigger>
      <TooltipContent side="right" className={className} onEscapeKeyDown={tip.onEscapeKeyDown}>{label}</TooltipContent>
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
        <TooltipContent side="right" onEscapeKeyDown={tip.onEscapeKeyDown}>{item.label}</TooltipContent>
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
