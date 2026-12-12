import type { PermissionName } from "@starterkit/shared/permissions";
import { canonicalSelection } from "@starterkit/shared/filter-selection";

export type NavIcon = "dashboard" | "users" | "roles" | "permissions" | "activity" | "signin" | "ds" | "profile" | "projects" | "members" | "integrations" | "approvals" | "workflows" | "reports" | "mappings";
export type NavGroup = "main" | "space" | "access" | "configuration" | "audit" | "personal";
/**
 * `shortcut` is "" for an item without one; `perm` null = every signed-in user. `children`, listed under the item in
 * the sidebar while its section is open: views of its own page (same path, a filter in the query) or pages below it
 * (a sub-route: another path), which share the item's permission (`pagePerm`) and breadcrumb. Children that are all
 * views of the item's own page, at an address of their own, are listed at all times (`listedChildren`: Approvals' Waiting for me).
 * `space`: a page every space has, at /spaces/<id>/<space>; `href` is its entry, which opens the current space's
 * (app/(main)/spaces/page.tsx), and the item is active on that page and below it.
 * `actions`: tasks the page search offers under "Actions", each only a link to a page below the item ("Create user" →
 * /users/new), shown by that page's own permission (`pagePerm`, `actionsFor`); its route still guards it.
 * `keywords`: other words the page search finds the item by (a former label).
 * `showcase`: the design-system catalog, shown only while the deployment exposes it (config DESIGN_SYSTEM_PAGES; its
 * pages answer 404 otherwise, `catalogHidden` in page-guard.ts).
 */
export type NavItem = {
  href: string; label: string; keywords?: readonly string[]; icon: NavIcon; shortcut: string; group: NavGroup; perm: PermissionName | null; children?: readonly NavChild[];
  space?: SpacePage; actions?: readonly NavAction[]; showcase?: true;
};
/** A palette action: a verb + object label and the page it opens (architecture.test.ts: a real page guarded by pagePerm). */
export type NavAction = { href: string; label: string };
/** The pages every space has (/spaces/<id>/<page>). */
export const SPACE_PAGES = ["members", "reports", "mappings"] as const;
export type SpacePage = (typeof SPACE_PAGES)[number];
export type NavChild = { href: string; label: string; icon?: NavIcon };
export type NavSection = { id: NavGroup; label: string; items: NavItem[] };

export const NAV: readonly NavItem[] = [
  { href: "/", label: "Dashboard", icon: "dashboard", shortcut: "G D", group: "main", perm: null },
  { href: "/projects", label: "Projects", icon: "projects", shortcut: "", group: "main", perm: "project.view", actions: [{ href: "/projects/new", label: "Create project" }] },
  { href: "/approvals", label: "Approvals", icon: "approvals", shortcut: "G V", group: "main", perm: null, children: [
    { href: "/approvals?mine=1", label: "Waiting for me" }, { href: "/approvals", label: "All requests" },
  ] },
  { href: "/spaces", label: "Members", icon: "members", shortcut: "G E", group: "space", perm: null, space: "members" },
  { href: "/reports", label: "Reports", icon: "reports", shortcut: "", group: "space", perm: null, space: "reports" },
  { href: "/mappings", label: "API mappings", icon: "mappings", shortcut: "", group: "space", perm: null, space: "mappings" },
  { href: "/users", label: "Users", icon: "users", shortcut: "G U", group: "access", perm: "user.view", actions: [{ href: "/users/new", label: "Create user" }] },
  { href: "/roles", label: "Roles", icon: "roles", shortcut: "G R", group: "access", perm: "role.view" },
  { href: "/permissions", label: "Permissions", icon: "permissions", shortcut: "G P", group: "access", perm: "permission.view" },
  { href: "/workflows", label: "Workflows", icon: "workflows", shortcut: "G W", group: "configuration", perm: "workflow.view", children: [
    { href: "/workflows", label: "Workflows" }, { href: "/workflows/rules", label: "Approval rules" },
  ] },
  // Named "Open API" until W2-2 (G O kept, D8: existing shortcuts stay); the page search still finds it by that name.
  { href: "/integrations", label: "Integrations", keywords: ["Open API"], icon: "integrations", shortcut: "G O", group: "configuration", perm: "integration.view", children: [
    { href: "/integrations", label: "Connectors" }, { href: "/integrations/calls", label: "Call log" },
  ] },
  { href: "/audit/activity", label: "Activity log", icon: "activity", shortcut: "G A", group: "audit", perm: "audit.view" },
  { href: "/audit/auth", label: "Sign-in log", icon: "signin", shortcut: "G S", group: "audit", perm: "audit.view" },
  { href: "/ds", label: "Design system", icon: "ds", shortcut: "", group: "personal", perm: null, showcase: true, children: [
    { href: "/ds", label: "Overview" }, { href: "/ds/foundations", label: "Foundations" }, { href: "/ds/components", label: "Components" },
    { href: "/ds/forms", label: "Forms" }, { href: "/ds/feedback", label: "Feedback" }, { href: "/ds/data", label: "Data display" },
    { href: "/ds/visuals", label: "Illustrations" }, { href: "/ds/motion", label: "Motion" },
  ] },
  { href: "/me", label: "Profile", icon: "profile", shortcut: "G M", group: "personal", perm: null },
];

/** Every group's heading, in sidebar order; a Record, so a NavGroup without a heading fails typecheck instead of hiding its items. */
const GROUPS: Record<NavGroup, string> = { main: "Main", space: "Space", access: "Access", configuration: "Configuration", audit: "Audit", personal: "Personal" };

/**
 * Sidebar sections for these permissions: items the user cannot open are left out, then empty groups. `noSpace` (the
 * caller is in no space) drops every page of a space, which all need one, unless they hold space.manage: /spaces is
 * where they create one. `showcase` false (the deployment hides the catalog) drops the catalog item.
 */
export function navFor(perms: ReadonlySet<PermissionName>, noSpace: boolean, showcase: boolean, reports = false, mappings = false): NavSection[] {
  const dropSpace = noSpace && !perms.has("space.manage");
  return (Object.keys(GROUPS) as NavGroup[])
    .map((id) => ({ id, label: GROUPS[id], items: NAV.filter((n) => n.group === id && (n.space !== "reports" || reports) && (n.space !== "mappings" || mappings) && !(dropSpace && n.space) && !(n.showcase && !showcase) && (n.perm === null || perms.has(n.perm))) }))
    .filter((s) => s.items.length > 0);
}

/** The palette actions of the items the viewer sees (navFor), each only when its own page's permission is held. */
export function actionsFor(perms: ReadonlySet<PermissionName>, noSpace: boolean, showcase: boolean): NavAction[] {
  return navFor(perms, noSpace, showcase).flatMap((s) => s.items).flatMap((n) => n.actions ?? []).filter((a) => {
    const need = pagePerm(a.href);
    return need === null || perms.has(need);
  });
}

/** Whether the path is the catalog's page or below it (page-guard `catalogHidden` answers 404 there while the deployment hides it). */
export const isShowcasePath = (pathname: string) => NAV.some((n) => n.showcase && isActive(pathname, n.href));

/** `exact`: active only on its own path. "/" is always exact. */
export function isActive(pathname: string, href: string, exact = false): boolean {
  const p = pathname.split(/[?#]/)[0] ?? "/";
  return href === "/" || exact ? p === href : p === href || p.startsWith(`${href}/`);
}

/**
 * The space page a space entry (/spaces) opens: the space of the page being viewed, else the remembered one (prefs
 * `space`) while it is in the list, else the first (the list is name A–Z). Null: none. The entry page redirects by it
 * on the server, and the navigation links straight to it once the switcher's list is in, so a client navigation never
 * shows the redirect's empty page.
 */
export function spaceEntry(page: SpacePage, spaces: readonly { id: string }[], remembered: string | null, current: string | null = null): string | null {
  const id = (spaces.find((s) => s.id === current) ?? spaces.find((s) => s.id === remembered) ?? spaces[0])?.id;
  return id ? `/spaces/${encodeURIComponent(id)}/${page}` : null;
}

/** Whether the path is on nav item `n`'s page: its href or below; a space page only its own entry and /spaces/<id>/<space>[/…]. */
export function onItem(pathname: string, n: Pick<NavItem, "href" | "space">): boolean {
  if (!n.space) return isActive(pathname, n.href);
  const p = clean(pathname);
  return p === n.href || new RegExp(`^/spaces/[^/]+/${n.space}(/|$)`).test(p);
}

export type Crumb = { label: string; href?: string; icon?: NavIcon };

/**
 * The child of `item` the URL shows, or null. A sub-route child (its path differs from the item's): on its path or
 * below it; sibling sub-routes are not nested in each other. A child on the item's own path, only on that exact path:
 * the one whose query matches on every key its siblings filter by (other parameters such as the sort aside; a child
 * without the key matches its absence).
 */
/**
 * The children the sidebar and the drawer list under item `n`: all of them while its page is open (`active`). Closed,
 * an item whose children are only views of its own page (Approvals: Waiting for me, All requests) still lists each view
 * with an address of its own, a destination of its own (D5: Waiting for me); a view at the item's own address (All
 * requests, /approvals) adds nothing beside the item's link, so it waits until the item is open. Any other item lists
 * none while closed. The rail lists children in the item's menu, all of them.
 */
export function listedChildren(n: NavItem, active: boolean): readonly NavChild[] {
  const children = n.children ?? [];
  if (active) return children;
  return children.every((c) => c.href.split("?")[0] === n.href) ? children.filter((c) => c.href !== n.href) : [];
}

export function activeChild(item: NavItem, pathname: string, sp: URLSearchParams): NavChild | null {
  const p = clean(pathname);
  const own = (c: NavChild) => c.href.split("?")[0] === item.href;
  if (p !== item.href) return item.children?.find((c) => !own(c) && isActive(p, c.href.split("?")[0]!)) ?? null;
  const views = item.children?.filter(own) ?? [];
  const q = (c: NavChild) => new URLSearchParams(c.href.split("?")[1] ?? "");
  const keys = [...new Set(views.flatMap((c) => [...q(c).keys()]))];
  return views.find((c) => keys.every((k) => JSON.stringify(canonicalSelection(q(c).getAll(k))) === JSON.stringify(canonicalSelection(sp.getAll(k))))) ?? null;
}

const clean = (pathname: string) => (pathname.split(/[?#]/)[0] ?? "/").replace(/\/+$/, "") || "/";
/** The nav page a path belongs to (longest href wins, so /audit/auth is not /audit). */
const navItemOf = (p: string) => [...NAV].sort((a, b) => b.href.length - a.href.length).find((n) => onItem(p, n));

/**
 * Top bar breadcrumb: the nav page the path belongs to, only when the viewer may open it (and not the catalog while
 * the deployment hides it, `showcase` false), so a page the role can't open ("Page not found") doesn't name itself in
 * the breadcrumb. A sub-page adds its own crumbs (PageHeader's trail).
 */
export function crumbs(pathname: string, perms: ReadonlySet<PermissionName>, showcase: boolean): Crumb[] {
  if (clean(pathname) === "/spaces") return []; // the no-space screen: "Members" would name a page the caller can't open
  const top = navItemOf(clean(pathname));
  return top && !(top.showcase && !showcase) && (top.perm === null || perms.has(top.perm)) ? [{ label: top.label, href: top.href, icon: top.icon }] : [];
}

/**
 * True on a page below its nav page (/users/<id>, /me/security): the nav crumb links back, the page's own trail
 * follows. A space's page (/spaces/<id>/members) is its nav page itself: the space is named in the switcher, not the
 * breadcrumb.
 */
export const isSubPage = (pathname: string) => {
  const p = clean(pathname);
  const top = navItemOf(p);
  return !!top && top.href !== p && !/^\/spaces\/[^/]+\/[^/]+$/.test(p);
};

/**
 * The permission a signed-in page needs, by path: its nav page's, with the finer rules of sub-pages (/users/new needs
 * user.create, /users/<id>/edit user.edit). The (main) layout answers a real 404 with it before streaming starts;
 * each page.tsx guards with the same (architecture.test.ts compares them), which covers client navigations.
 */
export function pagePerm(pathname: string): PermissionName | null {
  const p = clean(pathname);
  if (/^\/spaces\/[^/]+\/reports\/destinations$/.test(p)) return "integration.manage";
  if (/^\/spaces\/[^/]+\/mappings\/bindings$/.test(p)) return "integration.manage";
  if (p === "/users/new") return "user.create";
  if (/^\/users\/[^/]+\/edit$/.test(p)) return "user.edit";
  if (p === "/projects/new") return "project.create";
  if (/^\/projects\/[^/]+\/edit$/.test(p)) return "project.edit";
  return navItemOf(p)?.perm ?? null;
}
