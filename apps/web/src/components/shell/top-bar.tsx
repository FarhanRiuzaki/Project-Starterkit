"use client";

import { TimeControls } from "./time-controls";
import { ToolbarProvider } from "@starterkit/ui/ds/toolbar-context";
import { cn } from "@starterkit/ui/lib/cn";
import { Icon } from "@starterkit/ui/ui/icon";
import { SearchIcon, SidebarCollapseIcon, SidebarExpandIcon } from "@starterkit/ui/ui/icons";
import { Button } from "@starterkit/ui/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@starterkit/ui/ui/tooltip";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useAuth } from "@/lib/client/auth-context";
import { usePrefs } from "@/lib/client/prefs-context";
import { useTrail } from "@/lib/client/crumb-trail";
import { crumbs, isSubPage } from "@/lib/shared/nav";
import { refreshScope } from "@/lib/shared/time-controls";
import { openPalette } from "./command-palette";
import { MobileNav } from "./mobile-nav";
import { CrumbList } from "./crumb-list";
import { useNavHref } from "./sidebar";

const SEARCH = "Go to a page or task";

/** Keep both placements in the existing shell client boundary, without importing a list implementation. */
export function ListToolbarProvider({ children }: { children: ReactNode }) {
  return <ToolbarProvider extras={<TimeControls placement="list" />}>{children}</ToolbarProvider>;
}

/** Shared navbar: breadcrumb, scoped calendar range, refresh and search.
 * Phone list controls live in the list toolbar; dashboard and sessions retain their header controls. */
export function TopBar({ mark, wordmark, space, notifications }: { mark: ReactNode; wordmark: ReactNode; space?: ReactNode; notifications?: ReactNode }) {
  const path = usePathname();
  const { perms, showcase } = useAuth();
  const { prefs, update } = usePrefs();
  const collapsed = prefs.sidebar === "collapsed";
  const sidebarLabel = collapsed ? "Expand sidebar" : "Collapse sidebar";
  const navHref = useNavHref();
  const list = crumbs(path, perms, showcase);
  const sub = isSubPage(path);
  const trail = useTrail(path);
  // A sub-page opened from a view of its own nav page (an approval request from the queue's filters and page) sends
  // the nav crumb there too: on a phone the nav crumb is the only one shown, so it must not lose the view.
  const view = sub && trail[0]?.href && list[0] && new URL(trail[0].href, "http://x").pathname === list[0].href ? trail[0].href : null;
  const timeScope = refreshScope(path);
  const headerTime = timeScope && (path === "/" || path === "/me/sessions");
  return (
    <div data-shell-header data-time-controls={headerTime ? "visible" : undefined} data-print="hide" className="xl:relative flex min-h-14 shrink-0 flex-wrap items-center gap-3 border-b border-line px-6 max-md:sticky max-md:top-0 max-md:z-30 max-md:gap-x-2 max-md:gap-y-0 max-md:min-h-(--topbar-h) max-md:bg-sheet max-md:px-3 max-md:pt-safe">
      <MobileNav wordmark={wordmark} space={space} />
      <span className="contents md:hidden">{mark}</span>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button type="button" variant="secondary" size="icon" className="absolute top-1/2 left-0 z-10 hidden -translate-x-1/2 -translate-y-1/2 xl:inline-flex" data-slot="sidebar-toggle"
            aria-label={sidebarLabel} aria-expanded={!collapsed} aria-controls="app-sidebar"
            onClick={() => update({ sidebar: collapsed ? "expanded" : "collapsed" })}>
            <Icon icon={collapsed ? SidebarExpandIcon : SidebarCollapseIcon} className="size-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom">{sidebarLabel}</TooltipContent>
      </Tooltip>
      {/* A route without crumbs keeps the spacer but no empty landmark. */}
      {list.length === 0 ? <div className="flex-1" /> : <nav aria-label="Breadcrumb" className="min-w-0 flex-1 max-md:min-h-14 max-md:content-center">
        <CrumbList items={[...list, ...(sub ? trail : [])]} sub={sub} navHref={view ? (href) => (href === list[0]!.href ? view : navHref(href)) : navHref} />
      </nav>}
      {timeScope && <div className={cn("md:flex md:h-10 md:w-100 xl:w-128 md:shrink-0 md:items-center md:justify-end", headerTime ? "max-md:order-last max-md:w-full max-md:pb-2" : "max-md:hidden")}><TimeControls /></div>}
      {/* Below 1280 px the button is an icon: the tooltip shows its name on hover and focus, as the rail's items do. */}
      <Tooltip>
        <TooltipTrigger asChild>
          <button type="button" onClick={openPalette} aria-label={SEARCH} aria-keyshortcuts="Meta+K Control+K"
            className="inline-grid size-8 shrink-0 max-md:mr-1 cursor-pointer place-items-center rounded-md border border-line bg-card text-fg-2 transition-colors duration-(--dur-fast) hover:border-fg-4 xl:flex xl:w-auto xl:justify-start xl:gap-2 xl:px-2.5">
            <Icon icon={SearchIcon} className="size-4 shrink-0" /><span className="hidden whitespace-nowrap text-body-sm xl:inline">{SEARCH}</span>
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom" className="xl:hidden">{SEARCH}</TooltipContent>
      </Tooltip>
      {notifications}
    </div>
  );
}
