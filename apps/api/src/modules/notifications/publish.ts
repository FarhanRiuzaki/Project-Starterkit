import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { NOTIFICATION_RETENTION_DAYS } from "@starterkit/shared/notifications";
import { safeInternalPath } from "@starterkit/ui/lib/safe-path";
import { encryptSecret } from "../../kernel/crypto";
import type { InTx } from "../../kernel/db";
import { ApiError } from "../../kernel/errors";
import { enqueue, QUEUES } from "../../kernel/jobs";
import { specHash } from "../../kernel/versions";
import type { Ctx } from "../auth";
import { notificationDefinition } from "./registry";
import { notificationEvents } from "./schema";

export const notificationAad = (id: string) => `notification:${id}:payload`;
/** A durable intent; no external I/O. The business change and the job use this same transaction. */
export async function notify(tx: InTx, ctx: Ctx, input: { type: string; schemaVersion?: number; eventKey: string; subjectId: string; spaceId?: string | null; payload: unknown }) {
  const version = input.schemaVersion ?? 1, def = notificationDefinition(input.type, version);
  if (!def) throw new Error("Notification type is not registered");
  const eventKey = z.string().min(1).max(300).parse(input.eventKey);
  const subjectId = z.uuid().parse(input.subjectId), spaceId = input.spaceId ? z.uuid().parse(input.spaceId) : null;
  const payload = def.schema.parse(input.payload), plain = JSON.stringify(payload);
  if (Buffer.byteLength(plain) > 8192) throw new Error("Notification payload exceeds its limit");
  if (spaceId) {
    const scope = await tx.execute<{ allowed: boolean }>(sql`select space_visible(${spaceId}::uuid) as allowed`);
    if (!scope[0]?.allowed) throw new ApiError("forbidden");
  }
  const subject = { id: subjectId, spaceId, payload };
  const rendered = def.render(subject);
  if (!rendered.title || rendered.title.length > 200 || rendered.body.length > 2000 || (rendered.href && safeInternalPath(rendered.href) !== rendered.href)) throw new Error("Invalid notification template");
  const fingerprint = specHash({ subjectId, spaceId, version, payload });
  // The unique key serializes concurrent publishers. On retry use the original frozen audience.
  const existing = await tx.select().from(notificationEvents).where(and(eq(notificationEvents.type, input.type), eq(notificationEvents.eventKey, eventKey)));
  if (existing[0]) {
    if (existing[0].fingerprint !== fingerprint) throw new ApiError("duplicate", "This notification key describes another event.");
    return { id: existing[0].id, created: false };
  }
  const recipientIds = [...new Set(z.array(z.uuid()).max(5000).parse(await def.audience(tx, ctx, subject)))].sort();
  const id = Bun.randomUUIDv7();
  const [inserted] = await tx.insert(notificationEvents).values({ id, type: input.type, schemaVersion: version, eventKey, fingerprint, module: def.module,
    spaceId, subjectId, actorId: ctx.user.id, payloadEnc: encryptSecret(plain, notificationAad(id)), recipientIds,
    expiresAt: new Date(Date.now() + NOTIFICATION_RETENTION_DAYS * 86400000),
  }).onConflictDoNothing().returning();
  if (!inserted) {
    const [found] = await tx.select().from(notificationEvents).where(and(eq(notificationEvents.type, input.type), eq(notificationEvents.eventKey, eventKey)));
    if (!found || found.fingerprint !== fingerprint) throw new ApiError("duplicate", "This notification key describes another event.");
    return { id: found.id, created: false };
  }
  await enqueue(QUEUES.notificationFanout, { eventId: id, spaceId }, { key: id, tx });
  return { id, created: true };
}
