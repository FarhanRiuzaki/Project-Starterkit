import { eq } from "drizzle-orm";
import { PERMISSIONS, type PermissionName, SUPERADMIN_ROLE } from "@starterkit/shared/permissions";
import type { InTx } from "../../kernel/db";
import { permissions, rolePermissions, roles } from "../../modules/rbac";

export type SeedRole = { name: string; locked: boolean; perms: readonly PermissionName[] };

/**
 * The built-in global roles: Superadmin holds every permission and opens every space (isSuperadmin). Admin holds every
 * permission but role.*, permission.* and integration.debug (a connector call in full, DEC-053); Viewer reads users and the activity log. Maker and
 * Approver are the default people of the maker-checker flow: what they may do in a space comes from their space roles
 * (the local seed gives maker `maker`, approver `checker`); globally they read users and the activity log, and Approver
 * reads projects too (the reference approval trigger, projects.archive, counts only holders of project.view). None is
 * locked but Superadmin, so a later edit on the roles screen stays (ensureRoles).
 */
export const ROLES: SeedRole[] = [
  { name: SUPERADMIN_ROLE, locked: true, perms: PERMISSIONS },
  { name: "Admin", locked: false, perms: PERMISSIONS.filter((p) => !p.startsWith("role.") && !p.startsWith("permission.") && p !== "integration.debug") },
  { name: "Viewer", locked: false, perms: ["user.view", "audit.view"] },
  { name: "Maker", locked: false, perms: ["user.view", "audit.view"] },
  { name: "Approver", locked: false, perms: ["user.view", "audit.view", "project.view"] },
];

/** Each of `list` made when missing, with its permissions only then (later edits stay). */
export async function ensureRoles(tx: InTx, list: readonly SeedRole[]): Promise<void> {
  for (const r of list) {
    // The only possible conflict is the name (lower(name) index): the id is new.
    const [made] = await tx.insert(roles).values({ id: Bun.randomUUIDv7(), name: r.name, locked: r.locked }).onConflictDoNothing().returning({ id: roles.id });
    if (made) await tx.insert(rolePermissions).values(r.perms.map((permission) => ({ roleId: made.id, permission })));
  }
}

/** Role seeder (after seedPermissions): ROLES, and Superadmin always every permission in the catalog. Idempotent. */
export async function seedRoles(tx: InTx): Promise<void> {
  await ensureRoles(tx, ROLES);
  await tx.insert(rolePermissions)
    .select(tx.select({ roleId: roles.id, permission: permissions.name }).from(roles).crossJoin(permissions).where(eq(roles.name, SUPERADMIN_ROLE)))
    .onConflictDoNothing();
}
