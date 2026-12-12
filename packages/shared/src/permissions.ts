export type Action = "view" | "create" | "edit" | "delete" | "manage" | "publish" | "test" | "debug" | "generate" | "download" | "download_full" | "deliver" | "destination_manage";

export const MODULES: { key: "user" | "role" | "permission" | "audit" | "project" | "space" | "workflow" | "integration" | "member" | "report" | "mapping"; scope: "app" | "space"; actions: Action[] }[] = [
  { key: "user", scope: "app", actions: ["view", "create", "edit", "delete"] },
  { key: "role", scope: "app", actions: ["view", "create", "edit", "delete"] },
  { key: "permission", scope: "app", actions: ["view", "create"] },
  { key: "audit", scope: "app", actions: ["view"] },
  { key: "project", scope: "app", actions: ["view", "create", "edit", "delete"] },
  /** `space.view` lists every space and its members; `space.manage` creates spaces and manages any space's members (neither opens a space's data). */
  { key: "space", scope: "app", actions: ["view", "manage"] },
  /** `workflow.view` reads the approval workflows and the triggers' bindings; `workflow.manage` edits them (another holder publishes a workflow). */
  { key: "workflow", scope: "app", actions: ["view", "manage"] },
  /** `integration.view` reads the connectors and the call log (masked); `manage` edits, publishes another's version and replaces secrets; `debug` reads a call in full. */
  { key: "integration", scope: "app", actions: ["view", "manage", "debug"] },
  { key: "member", scope: "space", actions: ["manage"] },
  { key: "report", scope: "space", actions: ["view", "edit", "generate", "download", "download_full", "deliver", "destination_manage"] },
  { key: "mapping", scope: "space", actions: ["view", "edit", "publish", "test"] },
];

export type PermissionName =
  | "user.view" | "user.create" | "user.edit" | "user.delete"
  | "role.view" | "role.create" | "role.edit" | "role.delete"
  | "permission.view" | "permission.create"
  | "audit.view"
  | "project.view" | "project.create" | "project.edit" | "project.delete"
  | "space.view" | "space.manage"
  | "workflow.view" | "workflow.manage"
  | "integration.view" | "integration.manage" | "integration.debug"
  | "mapping.view" | "mapping.edit" | "mapping.publish" | "mapping.test"
  | "member.manage"
  | "report.view" | "report.edit" | "report.generate" | "report.download" | "report.download_full" | "report.deliver" | "report.destination_manage";

export type SpacePermission = string;

/** A permission name: `<module>.<action>`, an action of lowercase letters, digits or underscores (the module is checked against MODULES separately). */
export const PERMISSION_KEY = /^[a-z]+\.[a-z][a-z0-9_]{0,31}$/;

/** A catalog-shaped permission belongs to the scope of its registered module. */
export function isSpacePermission(name: string): boolean {
  if (!PERMISSION_KEY.test(name)) return false;
  const moduleKey = name.split(".")[0];
  return MODULES.some((entry) => entry.key === moduleKey && entry.scope === "space");
}

/** UI label of a module key or an action: "user" → "User", "view" → "View". */
export const permissionLabel = (part: string): string => part.charAt(0).toUpperCase() + part.slice(1).replaceAll("_", " ");

export const PERMISSIONS: readonly PermissionName[] = MODULES.flatMap((m) =>
  m.actions.map((a) => `${m.key}.${a}` as PermissionName),
);

/**
 * `perms` plus the module's `view` for any other action of that module (`user.edit` → `user.view`): a screen that
 * edits a list must be able to open it. Role saves (server and matrix) apply it, so a role never holds one without view.
 */
export function withViews<P extends string>(perms: Iterable<P>): Set<P> {
  const out = new Set(perms);
  for (const p of out) {
    const view = `${p.split(".")[0]}.view` as P & PermissionName;
    if (p === "report.download_full") out.add("report.download" as P);
    if (PERMISSIONS.includes(view)) out.add(view);
  }
  return out;
}

/** The locked built-in role that holds every permission. */
export const SUPERADMIN_ROLE = "Superadmin";
/**
 * A Superadmin may do everything and open everything: every space as if holding every space role. Maker-checker
 * (an approval request, a version in review) still holds: a Superadmin decides what someone else made, or overrides
 * with a reason, never their own request (DEC-052). Every action is in the activity log.
 */
export const isSuperadmin = (roles: readonly string[]): boolean => roles.includes(SUPERADMIN_ROLE);
