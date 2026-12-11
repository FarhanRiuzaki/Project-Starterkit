import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { decryptSecret } from "../../kernel/crypto";
import type { Tx } from "../../kernel/db";
import { type JobHandler, QUEUES } from "../../kernel/jobs";
import { appPermissions, permsOf, rolesOf } from "../auth";
import { memberships, withSpace } from "../spaces";
import { users } from "../users";
import { notificationAad } from "./publish";
import { inboxChanged } from "./realtime";
import { notificationDefinition } from "./registry";
import { notificationEvents as events, notificationInboxState as states, notificationItems as items } from "./schema";

const Job = z.object({ eventId: z.uuid(), spaceId: z.uuid().nullable() });
/** A batch and its checkpoint commit together. Retries and concurrent workers cannot duplicate inbox items. */
export async function fanoutNotification(on: Tx, input: unknown): Promise<void> {
  const job = Job.parse(input);
  let more = true;
  while (more) more = await withSpace({ spaceIds: job.spaceId ? [job.spaceId] : [], userId: null }, async tx => {
    const [event] = await tx.select().from(events).where(eq(events.id, job.eventId)).for("update");
    if (!event || event.status !== "pending") return false;
    const def = notificationDefinition(event.type, event.schemaVersion);
    if (!def || event.spaceId !== job.spaceId) {
      await tx.update(events).set({ status: "quarantined" }).where(eq(events.id, event.id));
      return false;
    }
    if (event.expiresAt <= new Date()) {
      await tx.update(events).set({ status: "complete" }).where(eq(events.id, event.id));
      return false;
    }
    const payload = def.schema.parse(JSON.parse(decryptSecret(event.payloadEnc, notificationAad(event.id))));
    const subject = { id: event.subjectId, spaceId: event.spaceId, payload };
    const rendered = def.render(subject);
    const audience = event.recipientIds.slice(event.processed, event.processed + 100);
    const people = audience.length ? await tx.select({ id: users.id, roles: rolesOf(users.id), perms: permsOf(users.id) }).from(users)
      .where(and(inArray(users.id, audience), eq(users.isActive, true))).orderBy(users.id) : [];
    for (const user of people) {
      const who = { user: { id: user.id, roles: user.roles }, perms: appPermissions(user.perms) };
      if (event.spaceId && !(await memberships(tx, user)).has(event.spaceId)) continue;
      const [allowed] = await tx.select({ ok: def.visible(who, sql`${event.subjectId}::uuid`, sql`${event.spaceId}::uuid`, sql`${event.id}::uuid`) }).from(users).where(eq(users.id, user.id));
      if (!allowed?.ok || (def.eligible && !(await def.eligible(tx, who, subject)))) continue;
      await tx.insert(states).values({ userId: user.id }).onConflictDoNothing();
      const [state] = await tx.update(states).set({ lastSeq: sql`${states.lastSeq} + 1` }).where(eq(states.userId, user.id)).returning();
      const added = await tx.insert(items).values({ id: Bun.randomUUIDv7(), eventId: event.id, recipientId: user.id, spaceId: event.spaceId,
        type: event.type, module: def.module, subjectId: event.subjectId, category: def.category, ...rendered,
        inboxSeq: state!.lastSeq, expiresAt: event.expiresAt }).onConflictDoNothing().returning({ id: items.id });
      if (added.length) await inboxChanged(tx, user.id);
    }
    const processed = event.processed + audience.length;
    const pending = processed < event.recipientIds.length;
    await tx.update(events).set({ processed, status: pending ? "pending" : "complete" }).where(eq(events.id, event.id));
    return pending;
  }, on);
}
export const notificationHandlers = (on: Tx): Partial<Record<typeof QUEUES.notificationFanout, JobHandler>> => ({
  [QUEUES.notificationFanout]: async job => { await fanoutNotification(on, job.data); },
});
