import { isSpacePermission } from "@starterkit/shared/permissions";
import { SPACE_ROLES } from "@starterkit/shared/spaces";
import { and, eq, inArray } from "drizzle-orm";
import type { Tx } from "../../kernel/db";
import { permissions, roles, rolePermissions } from "../rbac";
import { users } from "../users";
import { spaceMembers } from "./schema";

export type SpaceAccess = { roles: string[]; can: Set<string> };

/** Keep existing preset ordering. Additional keys follow in stable key order. */
export function orderedKeys(keys: Iterable<string>): string[] {
  const rest = new Set(keys);
  const presets = SPACE_ROLES.filter((key) => rest.delete(key));
  return [...presets, ...[...rest].sort()];
}

/** Read the scoped grants for the memberships on one page in a single join. */
export async function spaceAccessById(tx: Tx, userId: string, spaceIds: string[]): Promise<Map<string, SpaceAccess>> {
  const result = new Map<string, SpaceAccess>();
  if (!spaceIds.length) return result;
  const rows = await tx.select({ spaceId: spaceMembers.spaceId, key: spaceMembers.role, permission: rolePermissions.permission })
    .from(spaceMembers).innerJoin(roles, eq(roles.key, spaceMembers.role))
    .innerJoin(users, eq(users.id, spaceMembers.userId))
    // Password-change navigation still needs the membership keys, but confers no action rights.
    .leftJoin(rolePermissions, and(eq(rolePermissions.roleId, roles.id), eq(users.mustChangePassword, false)))
    .where(and(eq(spaceMembers.userId, userId), inArray(spaceMembers.spaceId, spaceIds)));
  for (const row of rows) {
    const access: SpaceAccess = result.get(row.spaceId) ?? { roles: [], can: new Set<string>() };
    access.roles.push(row.key);
    if (row.permission && isSpacePermission(row.permission)) access.can.add(row.permission);
    result.set(row.spaceId, access);
  }
  for (const access of result.values()) access.roles = orderedKeys(access.roles);
  return result;
}

export async function spaceAccessOf(tx: Tx, userId: string, spaceId: string): Promise<SpaceAccess> {
  return (await spaceAccessById(tx, userId, [spaceId])).get(spaceId) ?? { roles: [], can: new Set() };
}

/** Superadmins can act as any assignable role in an existing space, with every scoped catalog action. */
export async function fullSpaceAccess(tx: Tx): Promise<SpaceAccess> {
  const [keys, catalog] = await Promise.all([
    tx.select({ key: roles.key }).from(roles).where(eq(roles.locked, false)),
    tx.select({ name: permissions.name }).from(permissions),
  ]);
  return { roles: orderedKeys(keys.map((r) => r.key)), can: new Set(catalog.map((r) => r.name).filter(isSpacePermission)) };
}
