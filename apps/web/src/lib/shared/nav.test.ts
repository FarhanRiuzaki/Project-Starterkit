import { describe, expect, it } from "vitest";
import { actionsFor, activeChild, crumbs, isActive, isShowcasePath, isSubPage, listedChildren, NAV, navFor, onItem, pagePerm, spaceEntry, type NavItem } from "./nav";
import { DEFAULT_PREFS, viewHref } from "./prefs";
import { PERMISSIONS } from "@starterkit/shared/permissions";

const labels = (perms: Parameters<typeof navFor>[0], showcase = true) => navFor(perms, false, showcase).flatMap((s) => s.items.map((i) => i.label));

describe("navFor", () => {
  it("user.view sees Dashboard, Approvals, Members, Users, Design system, Profile only", () => {
    expect(labels(new Set(["user.view"]))).toEqual(["Dashboard", "Approvals", "Members", "Users", "Design system", "Profile"]);
  });

  it("no permissions: items without a permission only; empty groups disappear", () => {
    const sections = navFor(new Set(), false, true);
    expect(sections.map((s) => s.id)).toEqual(["main", "space", "personal"]);
    expect(labels(new Set())).toEqual(["Dashboard", "Approvals", "Members", "Design system", "Profile"]);
  });

  it("all permissions: every item, the brief's eight keeping their order (a new module's item goes anywhere between)", () => {
    const BRIEF = ["Dashboard", "Users", "Roles", "Permissions", "Activity log", "Sign-in log", "Design system", "Profile"];
    const all = NAV.map((n) => n.label);
    expect(all.filter((l) => BRIEF.includes(l))).toEqual(BRIEF);
    expect([all[0], ...all.slice(-2)]).toEqual(["Dashboard", "Design system", "Profile"]);
    expect(navFor(new Set(PERMISSIONS), false, true, true, true).flatMap(s => s.items.map(n => n.label))).toEqual(all);
    expect(labels(new Set(PERMISSIONS))).not.toContain("Reports");
  });

  it("a deployment that hides the catalog (showcase false) drops Design system for every role, Superadmin's every permission included", () => {
    for (const perms of [new Set(PERMISSIONS), new Set(["user.view", "audit.view"] as const), new Set<never>()]) {
      const off = labels(perms, false);
      expect(off).not.toContain("Design system");
      expect(off).toEqual(labels(perms).filter((l) => l !== "Design system"));
    }
    expect(navFor(new Set(), false, false).map((s) => s.id)).toEqual(["main", "space", "personal"]);
    expect(navFor(new Set(PERMISSIONS), false, false).flatMap((s) => s.items).flatMap((n) => [n.href, ...(n.children ?? []).map((c) => c.href)])
      .filter((h) => isShowcasePath(h))).toEqual([]);
  });

  it("the catalog is the one showcase item: /ds and every page below it, nothing else", () => {
    expect(NAV.filter((n) => n.showcase).map((n) => n.href)).toEqual(["/ds"]);
    for (const p of ["/ds", "/ds/", "/ds/forms", "/ds/data/x", "/ds?q=1"]) expect(isShowcasePath(p), p).toBe(true);
    for (const p of ["/", "/dsx", "/users", "/me", "/d", "/ds-pages"]) expect(isShowcasePath(p), p).toBe(false);
  });

  it("shortcuts are unique", () => {
    const keys = NAV.map((n) => n.shortcut).filter(Boolean);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("space group", () => {
  const S = "/spaces/5b0c1f2e-0000-4000-8000-000000000000";
  it("in no space the Space group is gone, other permitted items stay; a space.manage holder keeps it (Create space on /spaces)", () => {
    expect(navFor(new Set(), true, true).map((s) => s.id)).toEqual(["main", "personal"]);
    expect(navFor(new Set(["space.manage"]), true, true).map((s) => s.id)).toContain("space");
    expect(navFor(new Set(), false, true).map((s) => s.id)).toContain("space");
  });
  it("Members (G E) is the entry /spaces, active there and on a space's members page and below", () => {
    const m = NAV.find((n) => n.space === "members")!;
    expect([m.label, m.href, m.shortcut, m.group, m.perm]).toEqual(["Members", "/spaces", "G E", "space", null]);
    for (const p of ["/spaces", `${S}/members`, `${S}/members/x`]) expect(onItem(p, m), p).toBe(true);
    for (const p of ["/spacesx", `${S}/membersx`, "/users"]) expect(onItem(p, m), p).toBe(false);
  });
  it("a space's page is its nav page itself (the space is in the switcher); /spaces names nothing", () => {
    const all = new Set(PERMISSIONS);
    expect(crumbs(`${S}/members`, all, true).map((c) => c.label)).toEqual(["Members"]);
    expect(crumbs("/spaces", all, true)).toEqual([]);
    expect(isSubPage(`${S}/members`)).toBe(false);
    expect(pagePerm(`${S}/members`)).toBeNull(); // membership: the API decides (page-guard openSpace)
  });
});

describe("spaceEntry: where the space entry opens (its redirect and the navigation's link)", () => {
  const [A, B, C] = [{ id: "a" }, { id: "b" }, { id: "c" }];
  it("the space being viewed, else the remembered one while it is listed, else the first; none: null", () => {
    expect(spaceEntry("members", [A, B, C], "b")).toBe("/spaces/b/members");
    expect(spaceEntry("members", [A, B, C], "b", "c")).toBe("/spaces/c/members");
    expect(spaceEntry("members", [B, A], "gone")).toBe("/spaces/b/members");
    expect(spaceEntry("members", [A], "a", "gone")).toBe("/spaces/a/members");
    expect(spaceEntry("members", [], null)).toBeNull();
    expect(spaceEntry("members", [{ id: "a/b" }], null)).toBe("/spaces/a%2Fb/members");
  });
});

describe("isActive / crumbs", () => {
  it("/ is active only on /; others match sub-paths", () => {
    expect(isActive("/users/u-1", "/")).toBe(false);
    expect(isActive("/users/u-1", "/users")).toBe(true);
    expect(isActive("/usersx", "/users")).toBe(false);
  });
  it("breadcrumb: the nav page the path belongs to, then nothing for unknown; a sub-page is one below its nav page", () => {
    const all = new Set(PERMISSIONS);
    expect(crumbs("/audit/activity", all, true).map((c) => [c.label, c.href])).toEqual([["Activity log", "/audit/activity"]]);
    expect(crumbs("/users/u-1", all, true).map((c) => c.label)).toEqual(["Users"]);
    expect(crumbs("/nope", all, true)).toEqual([]);
    expect([isSubPage("/users"), isSubPage("/users/u-1"), isSubPage("/me/security"), isSubPage("/"), isSubPage("/nope")]).toEqual([false, true, true, false, false]);
  });
  it("breadcrumb: a page the viewer can't open doesn't name itself", () => {
    expect(crumbs("/roles", new Set(["user.view"]), true)).toEqual([]);
    expect(crumbs("/roles/role-admin", new Set(["user.view"]), true)).toEqual([]);
    expect(crumbs("/users/u-1", new Set(["user.view"]), true).map((c) => c.label)).toEqual(["Users"]);
  });
});

describe("pagePerm", () => {
  it("is the nav page's permission, with the finer rules for creating and editing users", () => {
    expect(pagePerm("/")).toBeNull();
    expect(pagePerm("/me/security")).toBeNull();
    expect(pagePerm("/users?page=2")).toBe("user.view");
    expect(pagePerm("/users/u-1")).toBe("user.view");
    expect(pagePerm("/users/new")).toBe("user.create");
    expect(pagePerm("/users/u-1/edit/")).toBe("user.edit");
    expect(pagePerm("/roles/role-admin")).toBe("role.view");
    expect(pagePerm("/permissions")).toBe("permission.view");
    expect(pagePerm("/audit/auth")).toBe("audit.view");
    expect(pagePerm("/nope")).toBeNull();
  });
});

describe("nav children", () => {
  const users = NAV.find((n) => n.href === "/users")!;
  it("Users has one navigation entry; its status views remain URL filters and the remembered view is preserved", () => {
    expect(users.children).toBeUndefined();
    expect(users.shortcut).toBe("G U");
    expect(navFor(new Set(PERMISSIONS), false, true).flatMap(s => s.items).filter(n => n.href === "/users")).toHaveLength(1);
    const query = "pageSize=25&role=Viewer&status=active&status=inactive";
    expect(viewHref(users.href, { ...DEFAULT_PREFS, views: { "/users": query } })).toBe(`/users?${query}`);
  });
  it("activeChild remains available for another module with named child views", () => {
    const item: NavItem = { ...users, children: [
      { href: "/users", label: "All", icon: "users" },
      { href: "/users?status=inactive", label: "Inactive", icon: "users" },
    ] };
    expect(activeChild(item, "/users", new URLSearchParams(""))?.label).toBe("All");
    expect(activeChild(item, "/users", new URLSearchParams("status=inactive&sort=-createdAt&page=2"))?.label).toBe("Inactive");
    expect(activeChild(item, "/users", new URLSearchParams("role=Admin"))?.label).toBe("All");
    expect(activeChild(item, "/users/u-1", new URLSearchParams(""))).toBeNull();
  });

  const ds = NAV.find((n) => n.href === "/ds")!;
  const none = new URLSearchParams("");
  it("Design system lists its eight pages in order, without icons", () => {
    expect(ds.children?.map((c) => [c.label, c.href])).toEqual([
      ["Overview", "/ds"], ["Foundations", "/ds/foundations"], ["Components", "/ds/components"], ["Forms", "/ds/forms"],
      ["Feedback", "/ds/feedback"], ["Data display", "/ds/data"], ["Illustrations", "/ds/visuals"], ["Motion", "/ds/motion"],
    ]);
    expect(ds.children?.some((c) => c.icon)).toBe(false);
    expect(NAV.filter((n) => n.children).map((n) => n.href)).toEqual(["/approvals", "/workflows", "/integrations", "/ds"]); // Configuration lists Workflows, then Integrations (W2-2)
  });
  it("a sub-route child is active on its path and below it; the child on the parent's path only on that exact path", () => {
    expect(activeChild(ds, "/ds", none)?.label).toBe("Overview");
    expect(activeChild(ds, "/ds/", new URLSearchParams("q=button"))?.label).toBe("Overview");
    expect(activeChild(ds, "/ds/forms", none)?.label).toBe("Forms");
    expect(activeChild(ds, "/ds/forms/x", none)?.label).toBe("Forms");
    expect(activeChild(ds, "/ds/forms/?tab=a#ds-time", none)?.label).toBe("Forms");
    expect(activeChild(ds, "/ds/data", none)?.label).toBe("Data display");
    expect(activeChild(ds, "/ds/formsx", none)).toBeNull();
    expect(activeChild(ds, "/ds/affect", none)).toBeNull();
    expect(activeChild(ds, "/users", none)).toBeNull();
  });
  it("sub-route and query children mix: a sub-route child never matches on the parent's own path", () => {
    const item: NavItem = { ...users, children: [
      { href: "/users/archive", label: "Archive" },
      { href: "/users", label: "All" },
      { href: "/users?status=inactive", label: "Inactive" },
    ] };
    expect(activeChild(item, "/users", none)?.label).toBe("All");
    expect(activeChild(item, "/users", new URLSearchParams("status=inactive"))?.label).toBe("Inactive");
    expect(activeChild(item, "/users/archive/2024", new URLSearchParams("status=inactive"))?.label).toBe("Archive");
    expect(activeChild(item, "/users/u-1", none)).toBeNull();
  });
  it("the breadcrumb and the page permission of a child page are its nav page's", () => {
    expect(crumbs("/ds/forms", new Set(), true).map((c) => [c.label, c.href])).toEqual([["Design system", "/ds"]]);
    // A deployment that hides the catalog: its 404 inside the shell (a client navigation) names nothing, for any role.
    expect(crumbs("/ds/forms", new Set(PERMISSIONS), false)).toEqual([]);
    expect(crumbs("/ds", new Set(), false)).toEqual([]);
    expect(crumbs("/users/u-1", new Set(PERMISSIONS), false).map((c) => c.label)).toEqual(["Users"]);
    expect([isSubPage("/ds"), isSubPage("/ds/forms")]).toEqual([false, true]);
    expect(pagePerm("/ds/motion")).toBeNull();
  });
});

describe("groups (W2-2)", () => {
  const sections = (perms: Parameters<typeof navFor>[0]) => navFor(perms, false, true).map((s) => [s.label, s.items.map((i) => i.label)]);
  it("every permission: Main, Space, Access (who can do what), Configuration (what the app is set up to do), Audit, Personal", () => {
    expect(sections(new Set(PERMISSIONS))).toEqual([
      ["Main", ["Dashboard", "Projects", "Approvals"]], ["Space", ["Members"]], ["Access", ["Users", "Roles", "Permissions"]],
      ["Configuration", ["Workflows", "Integrations"]], ["Audit", ["Activity log", "Sign-in log"]], ["Personal", ["Design system", "Profile"]],
    ]);
  });
  it("a role without a group's permissions sees no heading for it; one of the group's permissions brings the heading with that item only", () => {
    const ids = (perms: Parameters<typeof navFor>[0]) => navFor(perms, false, true).map((s) => s.id);
    expect(ids(new Set(["user.view", "audit.view"]))).toEqual(["main", "space", "access", "audit", "personal"]); // the demo Viewer
    expect(ids(new Set(["workflow.view"]))).toEqual(["main", "space", "configuration", "personal"]);
    expect(sections(new Set(["integration.view"]))).toContainEqual(["Configuration", ["Integrations"]]);
    expect(sections(new Set(["role.view", "workflow.view"]))).toContainEqual(["Access", ["Roles"]]);
  });
  it("a new item's group must be one of the declared groups (typecheck), and every declared item lands in a heading", () => {
    // @ts-expect-error "settings" is not a NavGroup: an item in an unknown group fails typecheck instead of vanishing from the sidebar.
    const unknown: NavItem = { href: "/settings", label: "Settings", icon: "ds", shortcut: "", group: "settings", perm: null };
    expect(unknown.group).toBe("settings");
    expect(navFor(new Set(PERMISSIONS), false, true, true, true).flatMap((s) => s.items)).toEqual([...NAV]);
  });
});

describe("Integrations (named Open API until W2-2)", () => {
  it("one item under Configuration for integration.view, its connectors and call log as children; every page below needs integration.view", () => {
    const o = NAV.find((n) => n.href === "/integrations")!;
    expect([o.label, o.group, o.perm, o.children?.map((c) => c.href)]).toEqual(["Integrations", "configuration", "integration.view", ["/integrations", "/integrations/calls"]]);
    for (const p of ["/integrations", "/integrations/calls", "/integrations/0190f5a0-0000-7000-8000-000000000001"]) expect(pagePerm(p)).toBe("integration.view");
    expect(labels(new Set(["user.view"]))).not.toContain("Integrations");
  });
  it("keeps its shortcut G O (D8: existing shortcuts stay) and its former name as a page search keyword; no destination is named Open API", () => {
    const o = NAV.find((n) => n.href === "/integrations")!;
    expect([o.shortcut, o.keywords]).toEqual(["G O", ["Open API"]]);
    expect(NAV.flatMap((n) => [n.label, ...(n.children ?? []).map((c) => c.label)])).not.toContain("Open API");
    expect(crumbs("/integrations/calls", new Set(["integration.view"]), true).map((c) => c.label)).toEqual(["Integrations"]);
  });
});

describe("Approvals and Workflows", () => {
  it("Approvals is for everyone, its views Waiting for me and All requests; Workflows needs workflow.view, its library and approval rules", () => {
    const a = NAV.find((n) => n.href === "/approvals")!;
    expect([a.group, a.perm, a.shortcut]).toEqual(["main", null, "G V"]);
    expect(activeChild(a, "/approvals", new URLSearchParams("mine=1"))?.label).toBe("Waiting for me");
    expect(activeChild(a, "/approvals", new URLSearchParams("status=pending"))?.label).toBe("All requests");
    const w = NAV.find((n) => n.href === "/workflows")!;
    expect([w.group, w.perm, w.shortcut]).toEqual(["configuration", "workflow.view", "G W"]);
    expect(activeChild(w, "/workflows/rules", new URLSearchParams())?.label).toBe("Approval rules");
    for (const p of ["/workflows", "/workflows/rules", "/workflows/0190f5a0-0000-7000-8000-000000000001"]) expect(pagePerm(p)).toBe("workflow.view");
    expect(pagePerm("/approvals/0190f5a0-0000-7000-8000-000000000001")).toBeNull();
    expect(labels(new Set(["user.view"]))).not.toContain("Workflows");
  });
});

describe("palette actions (actionsFor)", () => {
  it("Create user only for user.create; a viewer with user.view alone sees the Users page but not the action", () => {
    const labels = (perms: string[]) => actionsFor(new Set(perms) as Parameters<typeof actionsFor>[0], false, true).map((a) => a.label);
    expect(labels(["user.view", "user.create"])).toEqual(["Create user"]);
    expect(labels(["user.view"])).toEqual([]);
    expect(labels(["user.view", "audit.view"])).toEqual([]); // the demo Viewer
    expect(labels(["project.view", "project.create", "user.view", "user.create"])).toEqual(["Create project", "Create user"]);
    expect(labels([])).toEqual([]);
  });

  it("a deployment that hides the catalog offers no action into it; every other action stays", () => {
    const all = new Set(PERMISSIONS);
    expect(actionsFor(all, false, false)).toEqual(actionsFor(all, false, true).filter((a) => !isShowcasePath(a.href)));
    expect(actionsFor(all, false, false).map((a) => a.label)).toEqual(["Create project", "Create user"]);
  });

  it("every action is a page below its item whose page permission pagePerm names (architecture.test.ts checks its page.tsx)", () => {
    for (const n of NAV) for (const a of n.actions ?? []) {
      expect(a.href.startsWith(`${n.href}/`)).toBe(true);
      expect(pagePerm(a.href)).not.toBeNull();
    }
  });
});

describe("listedChildren: the children under an item in the sidebar and the drawer", () => {
  const listed = (active: boolean) => NAV.map((n) => [n.label, listedChildren(n, active).map((c) => c.label)] as const).filter(([, cs]) => cs.length);
  it("closed: only Approvals' Waiting for me (D5); All requests, at the item's own address, adds nothing beside the Approvals link", () => {
    expect(listed(false)).toEqual([["Approvals", ["Waiting for me"]]]);
  });
  it("open: every child of the item, Approvals' All requests included", () => {
    expect(listed(true)).toEqual(NAV.filter((n) => n.children?.length).map((n) => [n.label, n.children!.map((c) => c.label)]));
    expect(listedChildren(NAV.find((n) => n.href === "/approvals")!, true).map((c) => c.label)).toEqual(["Waiting for me", "All requests"]);
  });
  it("the rule is the address, not the label: a closed item of views lists each view whose address differs from its own", () => {
    const item: NavItem = { href: "/things", label: "Things", icon: "ds", shortcut: "", group: "main", perm: null, children: [
      { href: "/things?state=open", label: "Open things" }, { href: "/things", label: "All things" }, { href: "/things?mine=1", label: "My things" },
    ] };
    expect(listedChildren(item, false).map((c) => c.label)).toEqual(["Open things", "My things"]);
    expect(listedChildren({ ...item, children: [{ href: "/things/sub", label: "Sub" }, { href: "/things?x=1", label: "X" }] }, false)).toEqual([]);
  });
});
