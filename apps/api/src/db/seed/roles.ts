import { eq } from "drizzle-orm";
import { PERMISSIONS, type PermissionName, SUPERADMIN_ROLE } from "@starterkit/shared/permissions";
import type { SpaceRole } from "@starterkit/shared/spaces";
import type { InTx } from "../../kernel/db";
import { permissions, rolePermissions, roles } from "../../modules/rbac";

export type SeedRole = { name: string; locked: boolean; perms: readonly PermissionName[] };

/**
 * The built-in global roles: Superadmin holds every permission and opens every space (isSuperadmin). Admin holds every
 * permission but role.*, permission.*, report.*, mapping.* and integration.debug (a connector call in full, DEC-053); Viewer reads users and the activity log. Maker and
 * Approver are the default people of the maker-checker flow: what they may do in a space comes from their space roles
 * (the local seed gives maker `maker`, approver `checker`); globally they read users and the activity log, and Approver
 * reads projects too (the reference approval trigger, projects.archive, counts only holders of project.view). None is
 * locked but Superadmin, so a later edit on the roles screen stays (ensureRoles).
 */
export const ROLES: SeedRole[] = [
  { name: SUPERADMIN_ROLE, locked: true, perms: PERMISSIONS },
  { name: "Admin", locked: false, perms: PERMISSIONS.filter((p) => !p.startsWith("role.") && !p.startsWith("permission.") && p !== "integration.debug" && !p.startsWith("report.") && !p.startsWith("mapping.")) },
  { name: "Viewer", locked: false, perms: ["user.view", "audit.view"] },
  { name: "Maker", locked: false, perms: ["user.view", "audit.view"] },
  { name: "Approver", locked: false, perms: ["user.view", "audit.view", "project.view"] },
];

/** Explicit global presets, with permissions set only on insertion. */
export async function ensureRoles(tx: InTx, list: readonly SeedRole[]): Promise<void> {
  for (const r of list) {
    const id = Bun.randomUUIDv7();
    const [made] = await tx.insert(roles).values({ id, key: id, name: r.name, locked: r.locked }).onConflictDoNothing().returning({ id: roles.id });
    if (made && r.perms.length) await tx.insert(rolePermissions).values(r.perms.map((permission) => ({ roleId: made.id, permission })));
  }
}

const SPACE_PRESETS = [
  { key: "space_admin", name: "Space admin", perms: ["member.manage"] },
  { key: "maker", name: "Space maker", perms: [] },
  { key: "checker", name: "Space checker", perms: [] },
  { key: "viewer", name: "Space viewer", perms: [] },
] as const satisfies readonly { key: SpaceRole; name: string; perms: readonly PermissionName[] }[];

/** The migration normally supplies these rows. Recreate missing keys in a freshly emptied database. */
async function seedSpaceRoles(tx: InTx): Promise<void> {
  for (const { key, name, perms } of SPACE_PRESETS) {
    let label: string = name;
    let suffix = 2;
    while (!(await tx.select({ id: roles.id }).from(roles).where(eq(roles.key, key))).length) {
      const id = Bun.randomUUIDv7();
      const [made] = await tx.insert(roles).values({ id, key, name: label }).onConflictDoNothing().returning({ id: roles.id });
      if (made) {
        if (perms.length) await tx.insert(rolePermissions).values(perms.map((permission) => ({ roleId: id, permission })));
        break;
      }
      label = `${name} (${suffix++})`;
    }
  }
}

/** An install with its locked role already seeded keeps editable presets as the owner left them. */
export async function seedRoles(tx: InTx): Promise<void> {
  const [owner] = await tx.select({ id: roles.id }).from(roles).where(eq(roles.locked, true)).limit(1);
  if (!owner) await ensureRoles(tx, ROLES);
  await seedSpaceRoles(tx);
  await tx.insert(rolePermissions)
    .select(tx.select({ roleId: roles.id, permission: permissions.name }).from(roles).crossJoin(permissions).where(eq(roles.locked, true)))
    .onConflictDoNothing();
}
