import { and, eq, exists, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { db, type InTx } from "../../kernel/db";
import { one } from "../../kernel/pagination";
import type { Ctx } from "../auth";
import { notify, type NotificationDefinition } from "../notifications";
import { users } from "../users";
import { currentGrant } from "./access";
import { mappings } from "./schema";

const titles = {
  review: "Mapping ready for review",
  published: "Mapping published",
  rejected: "Mapping returned to draft",
  succeeded: "Mapping execution succeeded",
  failed: "Mapping execution failed",
  unknown: "Check mapping execution",
};
type Event = keyof typeof titles;
const payload = z.strictObject({ userId: z.uuid() });
export const mappingNotifications: NotificationDefinition[] = (Object.keys(titles) as Event[]).map((state) => ({
  type: "mapping." + state,
  version: 1,
  module: "mappings",
  category: state === "review" ? "action_required" : "activity",
  email: false,
  schema: payload,
  audience: async (tx, _ctx, event) => {
    const { userId } = payload.parse(event.payload);
    if (state !== "review") return [userId];
    const candidate = alias(users, "mapping_reviewer");
    return (
      await tx
        .select({ id: candidate.id })
        .from(candidate)
        .where(and(ne(candidate.id, userId), currentGrant(tx, candidate.id, sql`${event.spaceId}::uuid`, "mapping.publish")))
    ).map((r) => r.id);
  },
  visible: (who, subjectId, spaceId) =>
    exists(
      db
        .select(one)
        .from(mappings)
        .where(
          and(
            eq(mappings.id, subjectId),
            eq(mappings.spaceId, spaceId),
            currentGrant(db, who.user.id, mappings.spaceId, state === "review" ? "mapping.publish" : "mapping.view"),
          ),
        ),
    ),
  render: (event) => ({
    title: titles[state],
    body: "Open the mapping for details.",
    href: "/spaces/" + event.spaceId + "/mappings/" + event.id,
  }),
}));
export const notifyMapping = (
  tx: InTx,
  ctx: Ctx | null,
  state: Event,
  row: { id: string; spaceId: string },
  eventKey: string,
  userId: string,
) => notify(tx, ctx, { type: "mapping." + state, eventKey, subjectId: row.id, spaceId: row.spaceId, payload: { userId } });
