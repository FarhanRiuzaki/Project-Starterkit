import { and, desc, eq, gt, lte, sql } from "drizzle-orm";
import { isSuperadmin } from "@starterkit/shared/permissions";
import { REPORT_LIMITS } from "@starterkit/shared/reports";
import type { InTx } from "../../kernel/db";
import { ApiError } from "../../kernel/errors";
import { rolesOf } from "../auth";
import { roles } from "../rbac";
import type { DatasetProvider, DatasetScope } from "../reports";
import { users } from "../users";
import { spaceAccessOf } from "./access";
import { spaceMembers, spaces } from "./schema";

export async function canReadSpaceReports(tx: InTx, scope: DatasetScope): Promise<boolean> {
  const [actor] = await tx.select({ roles: rolesOf(users.id) }).from(users)
    .innerJoin(spaces, eq(spaces.id, scope.spaceId))
    .where(and(eq(users.id, scope.userId), eq(users.isActive, true), eq(users.mustChangePassword, false)));
  if (!actor) return false;
  if (isSuperadmin(actor.roles)) return true;
  return (await spaceAccessOf(tx, scope.userId, scope.spaceId)).can.has("report.view");
}

export const spaceMembersDataset: DatasetProvider = {
  sourceTable: spaceMembers,
  key: "spaces.members", version: 1, label: "Space members",
  fields: [
    { key: "name", label: "Display name", type: "text", sensitive: false },
    { key: "username", label: "Username", type: "text", sensitive: true },
    { key: "roleNames", label: "Role names", type: "text", sensitive: false },
    { key: "active", label: "Active", type: "boolean", sensitive: false },
  ],
  authorize: canReadSpaceReports,
  async boundary(tx, scope) {
    if (!await canReadSpaceReports(tx, scope)) throw new ApiError("forbidden");
    const [last] = await tx.select({ id: spaceMembers.userId }).from(spaceMembers)
      .where(eq(spaceMembers.spaceId, scope.spaceId)).orderBy(desc(spaceMembers.userId)).limit(1);
    return { kind: "live", cutoff: last?.id ?? "", capturedAt: new Date().toISOString() };
  },
  async read(tx, scope, boundary, cursor, limit) {
    if (!await canReadSpaceReports(tx, scope)) throw new ApiError("forbidden");
    if (!Number.isInteger(limit) || limit < 1 || limit > REPORT_LIMITS.page) throw new ApiError("bad_request", "Choose a page size from 1 to 500.");
    if (!boundary.cutoff) return { rows: [], next: null };
    const members = await tx.select({ id: users.id, name: users.name, username: users.username, active: users.isActive,
      roleNames: sql<string>`string_agg(${roles.name}, ', ' order by ${roles.name}, ${roles.key})` })
      .from(spaceMembers).innerJoin(users, eq(users.id, spaceMembers.userId)).innerJoin(roles, eq(roles.key, spaceMembers.role))
      .where(and(eq(spaceMembers.spaceId, scope.spaceId), lte(users.id, boundary.cutoff), cursor ? gt(users.id, cursor) : undefined))
      .groupBy(users.id).orderBy(users.id).limit(limit);
    return { rows: members.map(({ id, ...values }) => ({ id, values })), next: members.length === limit ? members.at(-1)!.id : null };
  },
  async authorizeArtifact(tx, scope, context) {
    return context.policyVersion === 1 && context.datasetVersion === 1 && canReadSpaceReports(tx, scope);
  },
};
