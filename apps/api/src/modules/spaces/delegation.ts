// Callers hold the spaceAdmins transaction lock across the checks and the writes they protect.
import { isSpacePermission } from "@starterkit/shared/permissions";
import type { RoleOptionQuery, SpaceRoleOptionDto } from "@starterkit/shared/contracts/rbac";
import { SPACE_ACTION } from "@starterkit/shared/spaces";
import { and, eq, ilike, inArray, ne, sql } from "drizzle-orm";
import { db, type InTx } from "../../kernel/db";
import { likeEscape, one, pageQuery, sortSql } from "../../kernel/pagination";
import { ApiError, notFound } from "../../kernel/errors";
import { actorPermissions, type Ctx } from "../auth";
import { roles, rolePermissions } from "../rbac";
import { users } from "../users";
import { spaceAccessOf } from "./access";
import { spaceMembers, spaces } from "./schema";

const manage = SPACE_ACTION.manageMembers;

/** The picker and write path use the same space-specific role and capability checks. */
function delegationBlock(global: boolean, local: { roles: string[]; can: Set<string> }, grants: ReadonlySet<string>, key: string, can: string[]) {
  const manager = local.can.has(manage);
  if (!global && !manager) return "You need permission to manage members.";
  if (!global && !local.roles.includes(key)) return "You can only assign roles you hold in this space.";
  if (can.some(p => !(global && grants.has(p)) && !(manager && local.can.has(p)))) return "This role grants a permission outside your delegation authority.";
  return null;
}

export async function spaceRoleOptions(q: RoleOptionQuery, ctx?: Ctx) {
  const where = q.q?.trim() ? ilike(roles.name, `%${likeEscape(q.q.trim())}%`) : undefined;
  if (ctx && !(await db.$count(spaces, eq(spaces.id, ctx.space!.id)))) throw notFound("space");
  const grants = sql<string[]>`array(${db.select({ p: rolePermissions.permission }).from(rolePermissions)
    .where(eq(rolePermissions.roleId, roles.id)).orderBy(rolePermissions.permission)})`;
  return pageQuery({
    rows: db.select({ key: roles.key, name: roles.name, locked: roles.locked, grants }).from(roles).where(where).$dynamic(),
    count: db.select(one).from(roles).where(where).$dynamic(), query: q,
    orderBy: sortSql(q.sort, { name: sql`lower(${roles.name})` }, "name", roles.id),
    map: (row): SpaceRoleOptionDto => {
      const can = row.grants.filter(isSpacePermission);
      const blockedReason = row.locked ? "This role is locked." : ctx
        ? delegationBlock(ctx.perms.has("space.manage"), ctx.space!, ctx.grantablePermissions, row.key, can) : null;
      return { key: row.key, name: row.name, can, assignable: !blockedReason, blockedReason };
    },
  });
}

/** Each changed key conveys workflow eligibility independently of the capabilities its definition carries. */
export async function assertMemberDelegation(tx: InTx, ctx: Ctx, spaceId: string, before: string[], after: string[]): Promise<void> {
  const grants = await actorPermissions(tx, ctx.user.id);
  const global = grants.has("space.manage");
  const local = await spaceAccessOf(tx, ctx.user.id, spaceId);
  const manager = local.can.has(manage);
  if (!global && !manager) throw new ApiError("forbidden");
  const changed = [...before.filter(key => !after.includes(key)), ...after.filter(key => !before.includes(key))];
  if (!changed.length) return;
  const rows = await tx.select({ key: roles.key, locked: roles.locked, permission: rolePermissions.permission }).from(roles)
    .leftJoin(rolePermissions, eq(rolePermissions.roleId, roles.id)).where(inArray(roles.key, changed));
  if (new Set(rows.map(r => r.key)).size !== changed.length || rows.some(r => r.locked)) {
    throw new ApiError("bad_request", "Choose an existing, unlocked role.");
  }
  if (rows.some(r => delegationBlock(global, local, grants, r.key, r.permission && isSpacePermission(r.permission) ? [r.permission] : []))) {
    throw new ApiError("forbidden", "You can only grant or remove roles within your delegation authority in this space.");
  }
}

function activeManagers(tx: InTx) {
  return tx.select({ spaceId: spaceMembers.spaceId }).from(spaceMembers)
    .innerJoin(users, and(eq(users.id, spaceMembers.userId), eq(users.isActive, true)))
    .innerJoin(roles, eq(roles.key, spaceMembers.role))
    .innerJoin(rolePermissions, and(eq(rolePermissions.roleId, roles.id), eq(rolePermissions.permission, manage)));
}

export async function hasManagerRole(tx: InTx, keys: string[]): Promise<boolean> {
  if (!keys.length) return false;
  return (await tx.select({ id: roles.id }).from(roles).innerJoin(rolePermissions, eq(rolePermissions.roleId, roles.id))
    .where(and(inArray(roles.key, keys), eq(rolePermissions.permission, manage))).limit(1)).length > 0;
}

/** A legacy empty space needs an active manager as its first member. Protect active managers of populated spaces. */
export async function assertMemberManagersRemain(tx: InTx, spaceId: string, userId: string, active: boolean, before: string[], after: string[]) {
  if (active && await hasManagerRole(tx, after)) return;
  if (!before.length && !(await tx.$count(spaceMembers, eq(spaceMembers.spaceId, spaceId)))) {
    throw new ApiError("last_space_admin", "Choose an active first member with a role that grants member management.");
  }
  if (active && await hasManagerRole(tx, before)) {
    const other = await activeManagers(tx).where(and(eq(spaceMembers.spaceId, spaceId), ne(users.id, userId))).limit(1);
    if (!other.length) throw new ApiError("last_space_admin", "Give another active member permission to manage members first.");
  }
}

/** Check only spaces with managers now. Every current grant there would have to disappear to strand a space. */
export async function assertManagersRemain(tx: InTx, change: { roleId?: string; nextPermissions?: string[]; inactiveUserIds?: string[] }): Promise<void> {
  const roleLost = change.roleId && !change.nextPermissions?.includes(manage) ? eq(roles.id, change.roleId) : undefined;
  const usersLost = change.inactiveUserIds?.length ? inArray(users.id, change.inactiveUserIds) : undefined;
  if (!roleLost && !usersLost) return;
  const lost = sql`(${roleLost ?? sql`false`} or ${usersLost ?? sql`false`})`;
  const affected = activeManagers(tx).where(lost).as("affected");
  const strandedIds = activeManagers(tx)
    .where(inArray(spaceMembers.spaceId, tx.select({ id: affected.spaceId }).from(affected)))
    .groupBy(spaceMembers.spaceId).having(sql`bool_and(${lost})`);
  const [stranded] = await tx.select({ name: spaces.name, code: spaces.code }).from(spaces)
    .where(inArray(spaces.id, strandedIds)).limit(1);
  if (stranded) throw new ApiError("last_space_admin", `Give another active member permission to manage members in ${stranded.name} (${stranded.code}) first.`);
}
