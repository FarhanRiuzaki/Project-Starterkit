import { isSuperadmin } from "@starterkit/shared/permissions";
import { and, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { db, type InTx } from "../../kernel/db";
import type { Ctx } from "../auth";
import { memberships, spaceAccessById, withSpace } from "../spaces";
import { connectorCalls as calls } from "./schema";

export type MappingOrigin = { spaceId: string; mappingId: string; mappingVersionId: string; executionId: string };
type Reference = { spaceId: SQL; mappingId: SQL; mappingVersionId: SQL };
type MappingVisibility = (tx: InTx, userId: string, reference: Reference) => SQL;
let visible: MappingVisibility = () => sql`false`;

/** The mapping owner supplies its existence and access check for this exact space, definition and version. */
export function registerMappingCallVisibility(predicate: MappingVisibility) {
  const previous = visible;
  visible = predicate;
  return () => { if (visible === predicate) visible = previous; };
}
export function mappingCallVisibility(tx: InTx, userId: string, reference: Reference) {
  return visible(tx, userId, reference);
}

/** Apply the same filter to rows, aggregate queries and encrypted payload reads, even on privileged test connections. */
export function withCallScope<T>(ctx: Ctx, read: (tx: InTx, predicate: SQL) => Promise<T>) {
  return db.transaction(async outer => {
    const ids = ctx.perms.has("integration.view") ? [...(await memberships(outer, ctx.user)).keys()] : [];
    const permitted = isSuperadmin(ctx.user.roles) ? ids :
      [...await spaceAccessById(outer, ctx.user.id, ids)].filter(([, access]) => access.can.has("mapping.view")).map(([id]) => id);
    return withSpace({ spaceIds: permitted, userId: ctx.user.id }, tx => {
      const scoped = permitted.length ? and(inArray(calls.spaceId, permitted), visible(tx, ctx.user.id, {
        spaceId: sql`${calls.spaceId}`, mappingId: sql`${calls.mappingId}`, mappingVersionId: sql`${calls.mappingVersionId}`,
      })) : undefined;
      return read(tx, or(isNull(calls.spaceId), scoped)!);
    }, outer);
  });
}
