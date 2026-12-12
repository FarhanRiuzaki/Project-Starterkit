import { and, eq, exists, sql } from "drizzle-orm";
import { z } from "zod";
import { isSuperadmin } from "@starterkit/shared/permissions";
import { db, type InTx } from "../../kernel/db";
import { one } from "../../kernel/pagination";
import { notify, type NotificationDefinition } from "../notifications";
import { roles, rolePermissions } from "../rbac";
import { spaceMembers } from "../spaces";
import type { FileRow } from "./file-access";

import type { SendRow } from "./sends";

const deliveryTitles = { sent: "Report delivered", send_failed: "Report delivery failed", unknown: "Check report delivery" };
const payload = z.strictObject({ requesterId: z.uuid() });
export const reportNotifications: NotificationDefinition[] = (["ready", "failed", "sent", "send_failed", "unknown"] as const).map(state => ({
  type: "report." + state, version: 1, module: "reports", category: "activity", email: false, schema: payload,
  audience: async (_tx, _ctx, event) => [payload.parse(event.payload).requesterId],
  visible: (who, _subject, spaceId) => isSuperadmin(who.user.roles) ? sql`true` : exists(db.select(one).from(spaceMembers)
    .innerJoin(roles, eq(roles.key, spaceMembers.role)).innerJoin(rolePermissions, eq(rolePermissions.roleId, roles.id))
    .where(and(eq(spaceMembers.spaceId, spaceId), eq(spaceMembers.userId, who.user.id), eq(rolePermissions.permission, "report.view")))),
  render: event => ({ title: state === "ready" ? "Report ready" : state === "failed" ? "Report generation failed" : deliveryTitles[state],
    body: state === "ready" ? "Your requested file is ready." : "Open Reports to check the status.", href: "/spaces/" + event.spaceId + "/reports" }),
}));
export const notifyReport = (tx: InTx, file: FileRow, state: "ready" | "failed") => notify(tx, null, {
  type: "report." + state, eventKey: file.id, subjectId: file.id, spaceId: file.spaceId, payload: { requesterId: file.requesterId },
});

export const notifyDelivery = (tx: InTx,s: SendRow,state: "failed" | "sent" | "unknown") => notify(tx,null,{
  type: "report." + (state === "failed" ? "send_failed" : state), eventKey:s.id, subjectId:s.id, spaceId:s.spaceId, payload:{requesterId:s.actorId},
});
