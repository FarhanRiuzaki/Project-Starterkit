import { and, eq, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { type NotificationDefinition } from "../notifications";
import { permsOf } from "../auth";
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
export const workflowNotifications = () => definitions;
