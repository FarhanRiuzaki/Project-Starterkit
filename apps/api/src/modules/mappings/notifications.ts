import { and, eq, exists, gt, ne, sql } from "drizzle-orm";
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
const REVIEW_BATCH = 100; // The hub fans out 100 at a time. A batch of UUIDs also fits its encrypted 8 KiB payload.
const payload = z.strictObject({ userId: z.uuid(), reviewers: z.array(z.uuid()).max(REVIEW_BATCH).optional() });
export const mappingNotifications: NotificationDefinition[] = (Object.keys(titles) as Event[]).map((state) => ({
  type: "mapping." + state,
  version: 1,
  module: "mappings",
  category: state === "review" ? "action_required" : "activity",
  email: false,
  schema: payload,
  audience: async (_tx, _ctx, event) => {
    const { userId, reviewers } = payload.parse(event.payload);
    return state === "review" ? (reviewers ?? []) : [userId];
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
export async function notifyMapping(
  tx: InTx,
  ctx: Ctx | null,
  state: Event,
  row: { id: string; spaceId: string },
  eventKey: string,
  userId: string,
) {
  const event = { type: "mapping." + state, subjectId: row.id, spaceId: row.spaceId };
  if (state !== "review") {
    await notify(tx, ctx, { ...event, eventKey, payload: { userId } });
    return;
  }

  const candidate = alias(users, "mapping_reviewer");
  let after: string | undefined;
  for (;;) {
    const batch = await tx
      .select({ id: candidate.id })
      .from(candidate)
      .where(
        and(
          ne(candidate.id, userId),
          after ? gt(candidate.id, after) : undefined,
          currentGrant(tx, candidate.id, sql`${row.spaceId}::uuid`, "mapping.publish"),
        ),
      )
      .orderBy(candidate.id)
      .limit(REVIEW_BATCH);
    if (!batch.length) return;
    const reviewers = batch.map((r) => r.id);
    await notify(tx, ctx, { ...event, eventKey: eventKey + "/" + reviewers[0], payload: { userId, reviewers } });
    if (batch.length < REVIEW_BATCH) return;
    after = batch.at(-1)!.id;
  }
}
