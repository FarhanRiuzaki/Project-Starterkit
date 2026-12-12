import { SUPERADMIN_ROLE } from "@starterkit/shared/permissions";
import { and, eq, exists, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { InTx } from "../../kernel/db";
import { ApiError } from "../../kernel/errors";
import { isUuid } from "../../kernel/parse";
import { rolesOf } from "../auth";
import type { MappingScope, MappingSourceProvider } from "../mappings";
import { roles } from "../rbac";
import { users } from "../users";
import { spaceMembers } from "./schema";

// Keep the actor's effective access, subject membership and active status in the SAME snapshot as the sample read.
function allowedSubject(tx: InTx, scope: MappingScope, subjectId: string) {
  const actor = alias(users, "mapping_actor");
  const member = alias(spaceMembers, "mapping_actor_member");
  const memberOfSpace = tx.select({ id: member.userId }).from(member)
    .where(and(eq(member.spaceId, scope.spaceId), eq(member.userId, actor.id)));
  const allowedActor = tx.select({ id: actor.id }).from(actor)
    .where(and(eq(actor.id, scope.userId), eq(actor.isActive, true), eq(actor.mustChangePassword, false),
      or(exists(memberOfSpace), sql`${SUPERADMIN_ROLE} = any(${rolesOf(actor.id)})`)));
  return and(eq(spaceMembers.spaceId, scope.spaceId), eq(users.id, subjectId), eq(users.isActive, true), exists(allowedActor));
}

export const spaceMemberSource: MappingSourceProvider = {
  key: "spaces.member", version: 1, label: "Space member",
  fields: [
    { key: "name", label: "Display name", type: "text", sensitive: false },
    { key: "username", label: "Username", type: "text", sensitive: true },
    { key: "active", label: "Active", type: "boolean", sensitive: false },
    { key: "roleNames", label: "Role names", type: "text", sensitive: false },
  ],
  async authorize(tx, scope, subjectId) {
    if (!isUuid(subjectId)) return false;
    const [subject] = await tx.select({ id: users.id }).from(spaceMembers).innerJoin(users, eq(spaceMembers.userId, users.id))
      .where(allowedSubject(tx, scope, subjectId)).limit(1);
    return !!subject;
  },
  async sample(tx, scope, subjectId) {
    if (!isUuid(subjectId)) throw new ApiError("forbidden");
    const [subject] = await tx.select({
      name: users.name, username: users.username, active: users.isActive,
      roleNames: sql<string>`string_agg(${roles.name}, ', ' order by ${roles.name}, ${roles.key})`
    })
      .from(spaceMembers).innerJoin(users, eq(spaceMembers.userId, users.id)).innerJoin(roles, eq(spaceMembers.role, roles.key))
      .where(allowedSubject(tx, scope, subjectId)).groupBy(users.id);
    if (!subject) throw new ApiError("forbidden");
    return subject;
  },
};
