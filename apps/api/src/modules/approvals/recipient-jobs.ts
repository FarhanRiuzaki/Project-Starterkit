import { and, eq, gt, inArray, isNull, or } from "drizzle-orm";
import { z } from "zod";
import { ROLE_KEY } from "@starterkit/shared/spaces";
import type { InTx, Tx } from "../../kernel/db";
import { enqueue, type JobHandler, QUEUES } from "../../kernel/jobs";
import { xactLock } from "../../kernel/locks";
import { specHash } from "../../kernel/versions";
import { inboxChanged, notify, resumeSingleRecipient } from "../notifications";
import { roles, userRoles } from "../rbac";
import { spaceMembers, spaces, withSpace } from "../spaces";
import { users } from "../users";
import { currentApprover } from "./eligibility";
import { approvalRecipientNotifications as bridge, approvalRequests as rq } from "./schema";

const Job = z.strictObject({ spaceId: z.uuid().optional(), userIds: z.array(z.uuid()).optional(), roleKeys: z.array(z.string().regex(ROLE_KEY)).optional(),
  requestId: z.uuid().optional(), cursor: z.uuid().optional() });
type Input = z.infer<typeof Job>;
const BATCH = 100;

function queuePage(tx: InTx, data: Input) {
  return enqueue(QUEUES.approvalRecipients, data, { tx, key: specHash(data) });
}

/** A repeated change during an active scan starts a fresh scan. Continuations have distinct keys. */
export async function enqueueApprovalRecipients(tx: InTx, input: Omit<Input, "cursor">): Promise<void> {
  await queuePage(tx, input);
  for (const id of new Set(input.userIds)) await inboxChanged(tx, id);
}

export async function signalApprovalRecipients(tx: InTx, requestId: string) {
  const seen = await tx.selectDistinct({ id: bridge.recipientId }).from(bridge).where(eq(bridge.requestId, requestId));
  for (const r of seen) await inboxChanged(tx, r.id);
}

/** Delete only this person's bridges before the account and its personal inbox are removed. Events retain their frozen audience. */
export async function removeApprovalRecipient(tx: InTx, userId: string) {
  const all = await tx.select({ id: spaces.id }).from(spaces);
  await withSpace({ spaceIds: all.map(s => s.id), userId: null }, scoped => scoped.delete(bridge).where(eq(bridge.recipientId, userId)), tx);
}

function affectedUsers(tx: InTx, job: Input) {
  const keys = job.roleKeys;
  const globalHolders = keys && tx.select({ id: userRoles.userId }).from(userRoles).innerJoin(roles, eq(roles.id, userRoles.roleId)).where(inArray(roles.key, keys));
  const members = keys && tx.select({ id: spaceMembers.userId }).from(spaceMembers).where(inArray(spaceMembers.role, keys));
  return tx.select({ id: users.id }).from(users).where(or(job.userIds && inArray(users.id, job.userIds),
    globalHolders && inArray(users.id, globalHolders), members && inArray(users.id, members)));
}

/** Checkpoint a bounded page in the same transaction as its events. Access changes and decisions see whole levels. */
export async function refreshApprovalRecipients(on: Tx, input: unknown): Promise<void> {
  const job = Job.parse(input);
  await on.transaction(async tx => {
    await xactLock(tx, "spaceAdmins");
    const affected = job.userIds || job.roleKeys ? affectedUsers(tx, job) : undefined;
    const scopeIds = job.spaceId ? [job.spaceId] : (await tx.select({ id: spaces.id }).from(spaces)
      .where(affected && inArray(spaces.id, tx.select({ id: spaceMembers.spaceId }).from(spaceMembers).where(inArray(spaceMembers.userId, affected))))).map(s => s.id);
    await withSpace({ spaceIds: scopeIds, userId: null }, async scoped => {
      const pending = await scoped.select({ id: rq.id, level: rq.currentLevel, spaceId: rq.spaceId, label: rq.label }).from(rq)
        .where(and(eq(rq.status, "pending"), job.requestId ? eq(rq.id, job.requestId) : undefined, job.cursor ? gt(rq.id, job.cursor) : undefined,
          job.spaceId ? eq(rq.spaceId, job.spaceId) : or(isNull(rq.spaceId), inArray(rq.spaceId, scopeIds))))
        .orderBy(rq.id).limit(BATCH).for("share");
      if (!pending.length) return;
      const recipients = await scoped.select({ requestId: rq.id, recipientId: users.id }).from(rq).crossJoin(users)
        .where(and(inArray(rq.id, pending.map(r => r.id)), affected && inArray(users.id, affected), currentApprover())).orderBy(rq.id, users.id);
      const requests = new Map(pending.map(r => [r.id, r]));
      for (const { requestId, recipientId } of recipients) {
        const r = requests.get(requestId)!;
        const event = await notify(scoped, null, { type: "approval.action_required", eventKey: `${r.id}:${r.level}:${recipientId}`,
          subjectId: r.id, spaceId: r.spaceId, payload: { recipientId, level: r.level, label: r.label.slice(0, 200) } });
        if (event.created) await scoped.insert(bridge).values({ requestId, spaceId: r.spaceId, level: r.level, recipientId, eventId: event.id });
        else await resumeSingleRecipient(scoped, event.id, recipientId);
      }
      if (job.roleKeys) {
        const prior = await scoped.selectDistinct({ id: bridge.recipientId }).from(bridge)
          .where(and(inArray(bridge.requestId, pending.map(r => r.id)), affected && inArray(bridge.recipientId, affected)));
        for (const r of prior) await inboxChanged(scoped, r.id);
      }
      if (pending.length === BATCH) await queuePage(scoped, { ...job, cursor: pending[BATCH - 1]!.id });
    }, tx);
  });
}

export const approvalRecipientHandlers = (on: Tx): Partial<Record<typeof QUEUES.approvalRecipients, JobHandler>> => ({
  [QUEUES.approvalRecipients]: job => refreshApprovalRecipients(on, job.data),
});
