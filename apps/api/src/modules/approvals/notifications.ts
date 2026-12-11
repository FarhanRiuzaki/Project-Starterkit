import { and, eq, exists, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { type NotificationDefinition } from "../notifications";
import { permsOf } from "../auth";
import { db } from "../../kernel/db";
import { one } from "../../kernel/pagination";
import { currentApprover } from "./eligibility";
import { approvalRecipientNotifications as bridge, approvalRequests as rq } from "./schema";
import { users } from "../users";

const Payload = z.object({ name: z.string().max(200), makerId: z.uuid(), version: z.number().int().positive() });
const definitions: NotificationDefinition[] = (["submitted", "published", "rejected"] as const).map(kind => ({
  type: `workflow.${kind}`, version: 1, module: "approvals", category: kind === "submitted" ? "action_required" : "activity",
  schema: Payload, email: false,
  audience: async (tx, _ctx, event) => {
    const payload = Payload.parse(event.payload);
    if (kind !== "submitted") return [payload.makerId];
    const rows = await tx.select({ id: users.id }).from(users).where(and(eq(users.isActive, true), ne(users.id, payload.makerId),
      sql`'workflow.manage' = any(${permsOf(users.id)})`));
    return rows.map(r => r.id);
  },
  visible: who => sql`${who.perms.has("workflow.view") && (kind !== "submitted" || who.perms.has("workflow.manage"))}`,
  render: event => {
    const p = Payload.parse(event.payload);
    return { title: kind === "submitted" ? "Workflow needs review" : kind === "published" ? "Workflow published" : "Workflow returned for changes",
      body: `${p.name} · Version ${p.version}`, href: `/workflows/${event.id}` };
  },
}));
const ActionPayload = z.object({ recipientId: z.uuid(), level: z.number().int().nonnegative(), label: z.string().max(200) });
definitions.push({
  type: "approval.action_required", version: 1, module: "approvals", category: "action_required", schema: ActionPayload, email: false,
  audience: async (_tx, _ctx, event) => [ActionPayload.parse(event.payload).recipientId],
  visible: (who, subjectId, spaceId, eventId) => exists(db.select(one).from(bridge)
    .innerJoin(rq, eq(rq.id, bridge.requestId)).innerJoin(users, eq(users.id, bridge.recipientId))
    .where(and(eq(bridge.eventId, eventId), eq(bridge.requestId, subjectId), eq(bridge.recipientId, who.user.id),
      sql`${bridge.spaceId} is not distinct from ${spaceId}`, eq(bridge.level, rq.currentLevel), currentApprover()))),
  render: event => {
    const p = ActionPayload.parse(event.payload);
    return { title: "Approval requested", body: `${p.label} · Level ${p.level + 1}`, href: `/approvals/${event.id}` };
  },
});
export const workflowNotifications = () => definitions;
