import { and, eq, exists, or, type SQL, type SQLWrapper, sql } from "drizzle-orm";
import type { z } from "zod";
import type { NotificationCategory } from "@starterkit/shared/notifications";
import type { PermissionName } from "@starterkit/shared/permissions";
import { db, type InTx } from "../../kernel/db";
import type { Ctx } from "../auth";
import { notificationEvents } from "./schema";

export type NotificationPrincipal = { user: { id: string; roles: readonly string[] }; perms: ReadonlySet<PermissionName> };
export type NotificationSubject = { id: string; spaceId: string | null; payload: unknown };
export type NotificationDefinition = {
  type: string; version: number; module: string; category: NotificationCategory; schema: z.ZodType;
  email: boolean;
  audience: (tx: InTx, ctx: Ctx | null, event: NotificationSubject) => Promise<string[]>;
  visible: (who: NotificationPrincipal, subjectId: SQLWrapper, spaceId: SQLWrapper, eventId: SQLWrapper) => SQL;
  eligible?: (tx: InTx, who: NotificationPrincipal, event: NotificationSubject) => Promise<boolean>;
  render: (event: NotificationSubject) => { title: string; body: string; href: string | null };
};
const definitions = new Map<string, NotificationDefinition>();
const key = (type: string, version: number) => `${type}@${version}`;
/** Explicit composition in the API, seed and worker. Re-registering the same definition is idempotent. */
export function registerNotifications(defs: readonly NotificationDefinition[]): void {
  for (const def of defs) {
    const k = key(def.type, def.version), existing = definitions.get(k);
    if (!/^[a-z][a-z0-9_.]+$/.test(def.type) || !Number.isSafeInteger(def.version) || def.version < 1) throw new Error("Invalid notification definition");
    if (existing && existing !== def) throw new Error(`Duplicate notification definition ${k}`);
    definitions.set(k, def);
  }
}
export const notificationDefinition = (type: string, version = 1) => definitions.get(key(type, version));
/** The same SQL predicate protects counts, lists, item changes, and worker delivery. Unknown types fail closed. */
export function visibleNotification(who: NotificationPrincipal, columns: { eventId: SQLWrapper; type: SQLWrapper; subjectId: SQLWrapper; spaceId: SQLWrapper }): SQL {
  return or(...[...definitions.values()].map((d) => and(eq(columns.type, d.type), exists(db.select({ id: notificationEvents.id }).from(notificationEvents).where(and(eq(notificationEvents.id, columns.eventId), eq(notificationEvents.schemaVersion, d.version)))), d.visible(who, columns.subjectId, columns.spaceId, columns.eventId)))) ?? sql`false`;
}
