"use client";

import { Kbd } from "@starterkit/ui/ds";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@starterkit/ui/ui/command";
import { Icon } from "@starterkit/ui/ui/icon";
import { ShortcutsIcon } from "@starterkit/ui/ui/icons";
import { Dialog, DialogContent, DialogTitle } from "@starterkit/ui/ui/dialog";
import { useRouter } from "next/navigation";
import { useRef } from "react";
import { useAuth } from "@/lib/client/auth-context";
import { navFor } from "@/lib/shared/nav";
import { leaveHeld } from "@/lib/client/use-leave-guard";
import { goKeys } from "@/lib/shared/shortcuts";
import { openShortcuts } from "./command-palette";
import { NavGlyph } from "./nav-icon";
import { useNavHref } from "./sidebar";

const PLACEHOLDER = "Search pages";

/**
 * The ⌘K dialog (cmdk). Loaded on first open by CommandPalette, so cmdk is not in any route's first load. On a phone it
 * hangs from the top edge (`phone="top"`), its results at most half the screen, so the keyboard doesn't cover them.
 * Focus: closed without going anywhere (Esc, ⌘K, a click outside), it returns to what had it when the palette opened
 * (Radix would look for a DialogTrigger, which the palette has none of, and leave it on the body); after a page is
 * chosen it is left to ArrivalFocus, which puts it on the new page's heading.
 */
export function PaletteDialog({ open, onOpenChange, noSpace }: { open: boolean; onOpenChange: (o: boolean) => void; noSpace: boolean }) {
  const router = useRouter();
  const { perms } = useAuth();
  const navHref = useNavHref();
  const opener = useRef<Element | null>(null);
  const leaving = useRef(false);
  const go = (href: string) => { leaving.current = true; onOpenChange(false); const to = navHref(href); if (!leaveHeld(to)) router.push(to); };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent phone="top" showCloseButton={false} className="top-24 translate-y-0 p-0 md:max-w-xl"
        onOpenAutoFocus={() => { opener.current = document.activeElement; leaving.current = false; }}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          // Not when the focus is already elsewhere: the shortcut list opened from the palette holds it.
          const back = opener.current;
          if (!leaving.current && document.activeElement === document.body && back instanceof HTMLElement && back.isConnected) back.focus();
        }}>
        <DialogTitle className="sr-only">Search pages</DialogTitle>
        <Command label="Command palette">
          <CommandInput placeholder={PLACEHOLDER} aria-label={PLACEHOLDER} />
          <CommandList className="max-md:max-h-[50dvh]">
            <CommandEmpty>No pages match.</CommandEmpty>
            <CommandGroup heading="Pages">
              {/* A submenu's pages follow their item ("Design system / Forms"); a child on the item's own path is the item. */}
              {navFor(perms, noSpace).flatMap((s) => s.items).flatMap((n) => [n, ...(n.children ?? []).filter((c) => c.href !== n.href)
                .map((c) => ({ href: c.href, label: `${n.label} / ${c.label}`, icon: n.icon, shortcut: "" }))]).map((n) => (
                <CommandItem key={n.href} value={`${n.label} ${n.href}`} onSelect={() => go(n.href)}>
                  <NavGlyph icon={n.icon} />{n.label}{n.shortcut && <span className="ml-auto"><Kbd keys={goKeys(n.shortcut)} /></span>}
                </CommandItem>
              ))}
            </CommandGroup>
            <CommandGroup heading="Help">
              <CommandItem value="Keyboard shortcuts" onSelect={() => { onOpenChange(false); openShortcuts(); }}>
                <Icon icon={ShortcutsIcon} />Keyboard shortcuts<span className="ml-auto"><Kbd keys={["?"]} /></span>
              </CommandItem>
            </CommandGroup>
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
