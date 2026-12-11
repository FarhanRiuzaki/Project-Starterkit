// Only a published workflow or a pending request needs a live selector. Completed chains keep their snapshots.
import { SPACE_ROLE_TOKENS, type Level, spaceRoleOf } from "@starterkit/shared/workflows";
import { and, eq, exists, inArray, isNull, notInArray, or, sql, type SQL } from "drizzle-orm";
import type { InTx } from "../../kernel/db";
import { ApiError } from "../../kernel/errors";
import { roles } from "../rbac";
import { spaces, withSpace } from "../spaces";
import { approvalRequests, workflows, workflowVersions } from "./schema";

/** Called under spaceAdmins, so a role rename or deletion cannot interleave with publication. */
export async function assertWorkflowRoleReferences(tx: InTx, levels: Level[]): Promise<void> {
  const selectors = new Set(levels.flatMap(level => level.groups.flatMap(group => group.roles)));
  if (!selectors.size) return;
  const entries = [...selectors];
  const catalog = await tx.select({ key: roles.key, name: roles.name, locked: roles.locked }).from(roles)
    .where(or(inArray(roles.key, entries.flatMap(s => spaceRoleOf(s) ?? [])), inArray(sql`lower(${roles.name})`, entries.map(s => s.toLowerCase()))))
    .orderBy(roles.id).for("share");
  const keys = new Set(catalog.filter(role => !role.locked).map(role => role.key));
  const names = new Set(catalog.map(role => role.name.toLowerCase()));
  for (const selector of selectors) {
    // Exact legacy tokens remain reserved even if a preset is deleted. Other legacy global names may contain a colon.
    const key = spaceRoleOf(selector);
    const exists = (key !== null && keys.has(key)) || (!SPACE_ROLE_TOKENS.includes(selector) && names.has(selector.toLowerCase()));
    if (!exists) throw new ApiError("invalid_state", `The role “${selector}” is unavailable. Update the workflow group to continue.`);
  }
}

/** The role integrity check returns only existence across all spaces, without returning any protected record. */
export async function assertRoleUnreferenced(tx: InTx, actorId: string, role: { key: string; name: string }, deleting: boolean) {
  const matches = (chain: SQL) => exists(tx.select({ one: sql`1` })
    .from(sql`jsonb_array_elements(${chain}) as level`)
    .crossJoin(sql`jsonb_array_elements(level->'groups') as grp`)
    .crossJoin(sql`jsonb_array_elements_text(grp->'roles') as selector`)
    .where(sql`(${notInArray(sql`selector`, SPACE_ROLE_TOKENS)} and lower(selector) = lower(${role.name}))
      or (${deleting} and selector = ${"space:" + role.key})`));
  const [live] = await tx.select({ id: workflows.id }).from(workflows)
    .innerJoin(workflowVersions, eq(workflows.id, workflowVersions.workflowId))
    .where(and(isNull(workflows.archivedAt), eq(workflowVersions.status, "published"), matches(sql`${workflowVersions.spec}->'levels'`))).limit(1);
  if (live) throw new ApiError("role_in_use", "A published workflow uses this role. Update its approval group first.");
  const ids = await tx.select({ id: spaces.id }).from(spaces);
  const [pending] = await withSpace({ spaceIds: ids.map(s => s.id), userId: actorId }, scoped =>
    scoped.select({ used: sql`true` }).from(approvalRequests)
      .where(and(eq(approvalRequests.status, "pending"), matches(sql`${approvalRequests.chain}`))).limit(1), tx);
  if (pending) throw new ApiError("role_in_use", "A pending approval uses this role. Complete or cancel the request first.");
}
