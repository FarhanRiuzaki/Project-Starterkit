// Reused by the approval engine, recipient refresh, and SQL filtering of the notification inbox.
import { SPACE_ROLE_TOKENS } from "@starterkit/shared/workflows";
import { and, eq, exists, inArray, notExists, notInArray, or, sql, type SQL } from "drizzle-orm";
import { db } from "../../kernel/db";
import { one } from "../../kernel/pagination";
import { roles, rolePermissions, userRoles } from "../rbac";
import { spaceMembers } from "../spaces";
import { users } from "../users";
import { allTriggers } from "./registry";
import { approvalDecisions as decisions, approvalRequests as rq } from "./schema";

/** SQL over a candidate users row. Exact legacy tokens stay reserved. Other historical global names win on collision. */
export function namedInGroup(group: SQL, space: SQL) {
  const selectors = sql`jsonb_array_elements_text(${group}->'roles') as selector(value)`;
  const token = sql`selector.value`;
  const namedRole = eq(sql`lower(${roles.name})`, sql`lower(${token})`);
  const globalMatch = exists(db.select(one).from(userRoles).innerJoin(roles, eq(roles.id, userRoles.roleId))
    .where(and(eq(userRoles.userId, users.id), namedRole)));
  const localMatch = exists(db.select(one).from(spaceMembers)
    .where(and(eq(spaceMembers.spaceId, space), eq(spaceMembers.userId, users.id), eq(token, sql`'space:' || ${spaceMembers.role}`))));
  const globalNameExists = exists(db.select(one).from(roles).where(namedRole));
  const selected = or(and(notInArray(token, SPACE_ROLE_TOKENS), globalMatch),
    and(localMatch, or(inArray(token, SPACE_ROLE_TOKENS), sql`not ${globalNameExists}`)));
  const explicit = db.select(one).from(sql`jsonb_array_elements_text(${group}->'users') as person(value)`)
    .where(eq(sql`lower(person.value)`, sql`${users.id}::text`));
  return or(exists(explicit), exists(db.select(one).from(selectors).where(selected)))!;
}

export function belongsToSpace(space: SQL) {
  return exists(db.select(one).from(spaceMembers).where(and(eq(spaceMembers.spaceId, space), eq(spaceMembers.userId, users.id))));
}
export function holdsPermission(permission: string) {
  return exists(db.select(one).from(userRoles).innerJoin(rolePermissions, eq(rolePermissions.roleId, userRoles.roleId))
    .where(and(eq(userRoles.userId, users.id), eq(rolePermissions.permission, permission))));
}

/** Correlated to both a request and candidate user. An 'all' group is open to every still-eligible, undecided person. */
export function currentApprover() {
  const space = sql`${rq.spaceId}`;
  const audience = or(...allTriggers().map(d => and(eq(rq.module, d.module), eq(rq.kind, d.kind),
    d.scope === "space" ? belongsToSpace(space) : and(sql`${space} is null`, holdsPermission(d.viewPerm)))));
  const group = sql`approval_group.value`;
  const made = db.select({ n: sql`count(*)` }).from(decisions).where(and(eq(decisions.requestId, rq.id),
    eq(decisions.level, rq.currentLevel), eq(decisions.groupIndex, sql`approval_group.ordinality - 1`), eq(decisions.decision, "approve"), eq(decisions.override, false)));
  const open = sql`case ${group}->'need'->>'kind'
    when 'all' then true when 'count' then (${made}) < (${group}->'need'->>'n')::int
    when 'any' then (${made}) = 0 else false end`;
  return and(eq(rq.status, "pending"), eq(users.isActive, true), sql`${users.id} is distinct from ${rq.requestedBy}`, audience ?? sql`false`,
    notExists(db.select(one).from(decisions).where(and(eq(decisions.requestId, rq.id), eq(decisions.userId, users.id)))),
    exists(db.select(one).from(sql`jsonb_array_elements(${rq.chain}->${rq.currentLevel}::int->'groups') with ordinality as approval_group(value, ordinality)`)
      .where(and(open, namedInGroup(group, space)))));
}
