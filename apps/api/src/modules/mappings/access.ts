import { and, eq, exists, or, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { SUPERADMIN_ROLE } from "@starterkit/shared/permissions";
import type { InTx, Tx } from "../../kernel/db";
import { ApiError, notFound } from "../../kernel/errors";
import { one } from "../../kernel/pagination";
import { currentMutationActor, rolesOf, type Ctx } from "../auth";
import { roles, rolePermissions } from "../rbac";
import { spaceMembers, spaces, withSpace } from "../spaces";
import { users } from "../users";
import { mappings, mappingVersions } from "./schema";

export type MappingPermission = "mapping.view" | "mapping.edit" | "mapping.publish" | "mapping.test";
export const inSpace = <T>(ctx: Ctx, f: (tx: InTx) => Promise<T>) => withSpace({ spaceIds: [ctx.space!.id], userId: ctx.user.id }, f);

export function currentGrant(tx: Tx, actor: string | SQLWrapper, space: SQLWrapper, permission: MappingPermission) {
  const membership = tx
    .select(one)
    .from(spaceMembers)
    .innerJoin(roles, eq(roles.key, spaceMembers.role))
    .innerJoin(rolePermissions, eq(rolePermissions.roleId, roles.id))
    .where(and(eq(spaceMembers.userId, users.id), eq(spaceMembers.spaceId, space), eq(rolePermissions.permission, permission)));
  return exists(
    tx
      .select(one)
      .from(users)
      .where(
        and(
          eq(users.id, actor),
          eq(users.isActive, true),
          eq(users.mustChangePassword, false),
          or(sql`${SUPERADMIN_ROLE} = any(${rolesOf(users.id)})`, exists(membership)),
        ),
      ),
  );
}
export function visibleMappingCall(tx: InTx, userId: string, ref: { spaceId: SQL; mappingId: SQL; mappingVersionId: SQL }) {
  return exists(
    tx
      .select(one)
      .from(mappings)
      .innerJoin(mappingVersions, and(eq(mappingVersions.mappingId, mappings.id), eq(mappingVersions.spaceId, mappings.spaceId)))
      .where(
        and(
          eq(mappings.spaceId, ref.spaceId),
          eq(mappings.id, ref.mappingId),
          eq(mappingVersions.id, ref.mappingVersionId),
          currentGrant(tx, userId, mappings.spaceId, "mapping.view"),
        ),
      ),
  );
}
export async function requireGrant(tx: InTx, spaceId: string, actorId: string, permission: MappingPermission) {
  const [space] = await tx
    .select({ status: spaces.status })
    .from(spaces)
    .where(and(eq(spaces.id, spaceId), currentGrant(tx, actorId, spaces.id, permission)))
    .for("share");
  if (!space) throw new ApiError("forbidden");
  if (space.status === "archived") throw new ApiError("space_archived");
}
export async function requestActor(tx: InTx, ctx: Ctx, spaceId: string, permission: MappingPermission) {
  const actor = await currentMutationActor(tx, ctx, null, "request");
  await requireGrant(tx, spaceId, actor.user.id, permission);
  return actor;
}
export async function mappingRow(tx: InTx, spaceId: string, id: string, lock = false) {
  const q = tx
    .select()
    .from(mappings)
    .where(and(eq(mappings.spaceId, spaceId), eq(mappings.id, id)));
  const [row] = lock ? await q.for("update") : await q;
  if (!row) throw notFound("mapping");
  return row;
}
export async function versionRow(tx: InTx, spaceId: string, mappingId: string, id: string) {
  const [row] = await tx
    .select()
    .from(mappingVersions)
    .where(and(eq(mappingVersions.spaceId, spaceId), eq(mappingVersions.mappingId, mappingId), eq(mappingVersions.id, id)));
  if (!row) throw notFound("mapping version");
  return row;
}
