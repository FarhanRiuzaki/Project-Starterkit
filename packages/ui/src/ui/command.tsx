"use client";

import { Command as CommandPrimitive, useCommandState } from "cmdk";
import * as React from "react";
import { Icon } from "./icon";
import { SearchIcon } from "./icons";
import { cn } from "../lib/cn";

function Command({ className, ...props }: React.ComponentProps<typeof CommandPrimitive>) {
  return <CommandPrimitive data-slot="command" className={cn("flex h-full w-full flex-col overflow-hidden bg-raised text-fg", className)} {...props} />;
}
/**
 * The search field (a combobox). Its aria-activedescendant always names the option drawn as selected (WCAG 4.1.2):
 * cmdk 1.1.1 sets it only after an arrow key (on open and after each query it reads the selection before the options
 * re-render) and writes its own value over a prop, so the attribute is set here once the options have rendered, after
 * every change of the selection, the query or cmdk's own value. Which option is selected, and what Enter does, stay cmdk's.
 */
function CommandInput({ className, ref, ...props }: React.ComponentProps<typeof CommandPrimitive.Input>) {
  const input = React.useRef<HTMLInputElement | null>(null);
  const value = useCommandState((s) => s.value);
  const search = useCommandState((s) => s.search);
  const ownId = useCommandState((s) => s.selectedItemId);
  React.useLayoutEffect(() => {
    const el = input.current;
    const id = el?.closest("[cmdk-root]")?.querySelector('[cmdk-item][aria-selected="true"]')?.id;
    if (id) el?.setAttribute("aria-activedescendant", id); else el?.removeAttribute("aria-activedescendant");
  }, [value, search, ownId]);
  const setRef = (el: HTMLInputElement | null) => {
    input.current = el;
    if (typeof ref === "function") ref(el); else if (ref) ref.current = el;
  };
  return (
    <div data-slot="command-search" className="flex h-12 items-center gap-2 border-b border-line px-4">
      <Icon icon={SearchIcon} className="size-4 shrink-0 text-fg-3" />
      <CommandPrimitive.Input ref={setRef} data-slot="command-input" className={cn("h-full w-full bg-transparent text-body text-fg outline-none placeholder:text-fg-3", className)} {...props} />
    </div>
  );
}
function CommandList({ className, ...props }: React.ComponentProps<typeof CommandPrimitive.List>) {
  return <CommandPrimitive.List data-slot="command-list" className={cn("scroll-quiet max-h-90 overflow-y-auto overscroll-contain p-2", className)} {...props} />;
}
function CommandEmpty(props: React.ComponentProps<typeof CommandPrimitive.Empty>) {
  return <CommandPrimitive.Empty data-slot="command-empty" className="py-8 text-center text-body-sm text-fg-2" {...props} />;
}
function CommandGroup({ className, ...props }: React.ComponentProps<typeof CommandPrimitive.Group>) {
  return <CommandPrimitive.Group data-slot="command-group" className={cn("[&_[cmdk-group-heading]]:eyebrow [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-fg-3", className)} {...props} />;
}
function CommandItem({ className, ...props }: React.ComponentProps<typeof CommandPrimitive.Item>) {
  return <CommandPrimitive.Item data-slot="command-item" className={cn("flex h-9 cursor-pointer items-center gap-2.5 rounded-md px-2 text-body-sm text-fg data-[disabled=true]:opacity-50 data-[selected=true]:bg-tray [&_svg]:size-4 [&_svg]:text-fg-3", className)} {...props} />;
}

/** For screen readers: how many items the search shows now (a polite status inside `Command`, read as it changes). */
function CommandCount() {
  const n = useCommandState((s) => s.filtered.count);
  return <p role="status" className="sr-only">{n === 1 ? "1 result" : `${n} results`}</p>;
}

export { Command, CommandCount, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList };
