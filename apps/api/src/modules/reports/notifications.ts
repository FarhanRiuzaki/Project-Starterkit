import { and, eq, exists, sql } from "drizzle-orm";
import { z } from "zod";
import { isSuperadmin } from "@starterkit/shared/permissions";
import { db, type InTx } from "../../kernel/db";
import { one } from "../../kernel/pagination";
import { notify, type NotificationDefinition } from "../notifications";
import { roles, rolePermissions } from "../rbac";
import { spaceMembers } from "../spaces";
import type { FileRow } from "./file-access";

const payload = z.strictObject({ requesterId: z.uuid() });
export const reportNotifications: NotificationDefinition[] = (["ready", "failed"] as const).map(state => ({
  type: "report." + state, version: 1, module: "reports", category: "activity", email: false, schema: payload,
  audience: async (_tx, _ctx, event) => [payload.parse(event.payload).requesterId],
  visible: (who, _subject, spaceId) => isSuperadmin(who.user.roles) ? sql`true` : exists(db.select(one).from(spaceMembers)
    .innerJoin(roles, eq(roles.key, spaceMembers.role)).innerJoin(rolePermissions, eq(rolePermissions.roleId, roles.id))
    .where(and(eq(spaceMembers.spaceId, spaceId), eq(spaceMembers.userId, who.user.id), eq(rolePermissions.permission, "report.view")))),
  render: event => ({ title: state === "ready" ? "Report ready" : "Report generation failed",
    body: state === "ready" ? "Your requested file is ready." : "Open Reports to check the file status.", href: "/spaces/" + event.spaceId + "/reports" }),
}));
export const notifyReport = (tx: InTx, file: FileRow, state: "ready" | "failed") => notify(tx, null, {
  type: "report." + state, eventKey: file.id, subjectId: file.id, spaceId: file.spaceId, payload: { requesterId: file.requesterId },
});
