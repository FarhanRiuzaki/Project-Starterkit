import { beforeEach, expect, it } from "bun:test";
import { and, eq } from "drizzle-orm";
import type { Level } from "@starterkit/shared/workflows";
import { call, resetData, signIn } from "../../../../../test/helpers/app";
import { holdTx, lockWaiters } from "../../../../../test/helpers/db";
import { db } from "../../../../kernel/db";
import { boss, QUEUES } from "../../../../kernel/jobs";
import { fanoutNotification, notificationEvents, resumeSingleRecipient } from "../../../notifications";
import { asAppRole } from "../../../../../test/helpers/app-role";
import { registerTriggers } from "../..";
import { roles } from "../../../rbac";
import { spaceMembers, spaces, withSpace } from "../../../spaces";
import { enqueueApprovalRecipients, refreshApprovalRecipients } from "../../recipient-jobs";
import { users } from "../../../users";
import { approvalDecisions, approvalRecipientNotifications as bridge, approvalRequests } from "../../schema";

beforeEach(resetData);
const person = async (name: string) => (await db.select().from(users).where(eq(users.username, name)))[0]!;
const approve = (id: string, token: string) => call("POST", "/v1/approval-requests/" + id + "/approve", { token, body: {} });
const visibleItems = async (token: string, requestId: string) => {
  const { items } = await (await call("GET", "/v1/notifications", { token })).json() as { items: { id: string; href: string }[] };
  return items.filter(i => i.href === "/approvals/" + requestId);
};

it("deduplicates current-level events and hides old levels, revoked access and the requester's own action", async () => {
  const maker = await person("superadmin"), a = await person("admin"), b = await person("twofa");
  const token = await signIn("twofa"), first = await signIn("admin"), requester = await signIn("superadmin");
  const requestId = crypto.randomUUID();
  const chain: Level[] = [0, 1].map(() => ({ name: "Review", groups: [{ roles: [], users: [a.id, b.id, maker.id], need: { kind: "any" } }] }));
  await db.insert(approvalRequests).values({ id: requestId, module: "projects", kind: "archive", subjectId: crypto.randomUUID(), label: "Change", workflowName: "Review", ruleName: "Default", requestedBy: maker.id, chain });
  expect(QUEUES).toHaveProperty("approvalRecipients");
  const refresh = () => refreshApprovalRecipients(db, { requestId });
  const fanout = async () => {
    for (const event of await db.select().from(notificationEvents).where(eq(notificationEvents.subjectId, requestId)))
      await fanoutNotification(db, { eventId: event.id, spaceId: null });
  };
  await Promise.all([refresh(), refresh()]);
  await fanout();
  const before = await visibleItems(token, requestId);
  expect(before).toHaveLength(1);
  await refresh();
  await fanout();
  expect(await visibleItems(token, requestId)).toEqual(before);
  expect(await visibleItems(requester, requestId)).toHaveLength(0);
  expect((await approve(requestId, requester)).status).toBe(409);
  const [advanced] = await Promise.all([approve(requestId, first), refresh()]);
  expect(advanced.status).toBe(200);
  expect(await visibleItems(token, requestId)).toHaveLength(0);
  await refresh();
  await fanout();
  const current = await visibleItems(token, requestId);
  expect(current).toHaveLength(1);
  expect(current[0]!.id).not.toBe(before[0]!.id);
  expect(await visibleItems(first, requestId)).toHaveLength(0);
  await db.update(approvalRequests).set({ status: "cancelled" }).where(eq(approvalRequests.id, requestId));
  expect(await visibleItems(token, requestId)).toHaveLength(0);
  expect((await call("PATCH", "/v1/notifications/" + current[0]!.id, { token, body: { action: "read", version: 1 } })).status).toBe(404);
});

it("a checker waiting for a locked request must still hold the original live session", async () => {
  const a = await person("admin"), token = await signIn("admin");
  const id = crypto.randomUUID();
  await db.insert(approvalRequests).values({ id, module: "projects", kind: "archive", subjectId: crypto.randomUUID(), label: "Review",
    workflowName: "Review", ruleName: "", chain: [0, 1].map(() => ({ name: "", groups: [{ roles: [], users: [a.id], need: { kind: "any" } }] })) });
  const hold = await holdTx(tx => tx.select().from(approvalRequests).where(eq(approvalRequests.id, id)).for("update"));
  try {
    const decision = approve(id, token);
    expect(await lockWaiters(1, "%approval_requests%for update%")).toBe(true);
    expect((await call("POST", "/v1/auth/logout", { token })).status).toBe(200);
    await hold.commit();
    expect((await decision).status).toBe(401);
  } finally { await hold.rollback(); }
});

it("updates recipients after membership grants transactionally, hides a revoked checker, and restores the same event after skipped fanout", async () => {
  registerTriggers([{ module: "dynamic", kind: "review", scope: "space", label: "Review", description: "", fields: [], onApproved: async () => {} }]);
  const requester = await person("superadmin"), checker = await person("viewer");
  const root = await signIn("superadmin"), token = await signIn("viewer");
  const spaceId = crypto.randomUUID(), requestId = crypto.randomUUID(), role = crypto.randomUUID();
  await db.insert(spaces).values({ id: spaceId, name: "Review", code: "review" });
  await db.insert(roles).values({ id: role, key: role, name: "Space reviewer" });
  await db.insert(spaceMembers).values([{ spaceId, userId: requester.id, role: "space_admin" }, { spaceId, userId: checker.id, role: "viewer" }]);
  await db.insert(approvalRequests).values({ id: requestId, spaceId, module: "dynamic", kind: "review", subjectId: crypto.randomUUID(), label: "Change",
    requestedBy: requester.id, workflowName: "Review", ruleName: "", chain: [{ name: "", groups: [{ roles: ["space:" + role], users: [], need: { kind: "all" } }] }] });

  const input = { spaceId, userIds: [checker.id] };
  const queue = await boss();
  const queued = () => queue.findJobs(QUEUES.approvalRecipients, { data: { spaceId }, queued: true });
  const change = (roleKey: string) => call("PUT", `/v1/spaces/${spaceId}/members/${checker.id}`, { token: root, body: { roles: [roleKey] } });
  const run = (job: unknown) => db.transaction(async tx => { await asAppRole(tx); await refreshApprovalRecipients(tx, job); });
  const summary = async () => (await (await call("GET", "/v1/notifications/summary", { token })).json()) as { unread: number };
  const seen = (scope: string[]) => withSpace({ spaceIds: scope, userId: checker.id }, async tx => { await asAppRole(tx); return tx.select().from(bridge).where(eq(bridge.requestId, requestId)); });

  await expect(db.transaction(async tx => {
    await enqueueApprovalRecipients(tx, input);
    throw new Error("roll back grant");
  })).rejects.toThrow("roll back grant");
  expect(await queued()).toHaveLength(0);
  expect((await change(role)).status).toBe(200);
  const [job] = await queued();
  expect(job!.data).toEqual(input);
  await expect(db.transaction(async tx => {
    await asAppRole(tx);
    await refreshApprovalRecipients(tx, job!.data);
    throw new Error("roll back events");
  })).rejects.toThrow("roll back events");
  expect(await seen([spaceId])).toHaveLength(0);
  expect(await db.$count(notificationEvents, eq(notificationEvents.subjectId, requestId))).toBe(0);
  await run(job!.data);
  const [b] = await seen([spaceId]);
  expect(b).toMatchObject({ requestId, recipientId: checker.id, level: 0 });
  expect(await seen([])).toHaveLength(0);
  expect(await seen([crypto.randomUUID()])).toHaveLength(0);
  await expect(withSpace({ spaceIds: [], userId: checker.id }, async tx => {
    await asAppRole(tx);
    await tx.insert(bridge).values({ ...b!, level: 1, spaceId: null });
  })).rejects.toMatchObject({ cause: { errno: "23514" } });
  const deliver = () => db.transaction(async tx => { await asAppRole(tx); await fanoutNotification(tx, { eventId: b!.eventId, spaceId }); });
  expect((await change("viewer")).status).toBe(200);
  await deliver();
  expect(await visibleItems(token, requestId)).toHaveLength(0);
  expect((await change(role)).status).toBe(200);
  await run(input);
  await run(input);
  await deliver();
  const visible = await visibleItems(token, requestId);
  expect(visible).toHaveLength(1);
  expect((await summary()).unread).toBe(1);
  expect((await change("viewer")).status).toBe(200);
  expect(await visibleItems(token, requestId)).toHaveLength(0);
  expect((await summary()).unread).toBe(0);
  expect((await approve(requestId, token)).status).toBe(403);
  expect((await call("PATCH", "/v1/notifications/" + visible[0]!.id, { token, body: { action: "read", version: 1 } })).status).toBe(404);
  expect(await seen([spaceId])).toEqual([b!]);
  expect((await db.select().from(notificationEvents).where(eq(notificationEvents.id, b!.eventId)))[0]!.recipientIds).toEqual([checker.id]);
});

it("current-level count and all groups stop notifying completed groups and prior deciders", async () => {
  const a = await person("admin"), b = await person("twofa"), c = await person("superadmin");
  const token = await signIn("superadmin"), requestId = crypto.randomUUID();
  await call("GET", "/v1/approvals", { token });
  const chain: Level[] = [{ name: "", groups: [
    { roles: [], users: [a.id, b.id, c.id], need: { kind: "count", n: 2 } },
    { roles: [], users: [a.id, b.id], need: { kind: "all" } },
  ] }];
  await db.insert(approvalRequests).values({ id: requestId, module: "projects", kind: "archive", subjectId: crypto.randomUUID(), label: "Count review", workflowName: "Review", ruleName: "", chain });
  const refresh = async () => {
    await refreshApprovalRecipients(db, { requestId });
    for (const e of await db.select().from(notificationEvents).where(eq(notificationEvents.subjectId, requestId))) await fanoutNotification(db, { eventId: e.id, spaceId: null });
  };
  await refresh();
  expect(await visibleItems(token, requestId)).toHaveLength(1);
  await db.insert(approvalDecisions).values([a, b].map(u => ({ id: crypto.randomUUID(), requestId, userId: u.id, level: 0, groupIndex: 0, decision: "approve" })));
  expect(await visibleItems(token, requestId)).toHaveLength(0);
  expect((await approve(requestId, token)).status).toBe(403);
  expect(await visibleItems(await signIn("admin"), requestId)).toHaveLength(0);
});

it("resumes at the hundredth waiting request and commits the checkpoint with the batch", async () => {
  const checker = await person("admin");
  const token = await signIn("admin");
  await call("GET", "/v1/approvals", { token });
  const ids = Array.from({ length: 101 }, () => Bun.randomUUIDv7()).sort();
  await db.insert(approvalRequests).values(ids.map(id => ({ id, module: "projects", kind: "archive", subjectId: id, label: "Batch",
    workflowName: "Review", ruleName: "", chain: [{ name: "", groups: [{ roles: [], users: [checker.id], need: { kind: "any" } }] }] })));
  const input = { userIds: [checker.id] };
  await refreshApprovalRecipients(db, input);
  expect(await db.$count(bridge)).toBe(100);
  const [next] = await (await boss()).findJobs(QUEUES.approvalRecipients, { data: { ...input, cursor: ids[99] }, queued: true });
  expect(next!.data).toEqual({ ...input, cursor: ids[99] });
  await refreshApprovalRecipients(db, next!.data);
  await refreshApprovalRecipients(db, next!.data);
  expect(await db.$count(bridge)).toBe(101);
  expect(await db.$count(bridge, and(eq(bridge.requestId, ids[100]!), eq(bridge.recipientId, checker.id)))).toBe(1);
});

it("recipient refresh waits for an in-flight skipped delivery before rearming it", async () => {
  const a = await person("admin"), requestId = crypto.randomUUID();
  const token = await signIn("admin");
  await call("GET", "/v1/approvals", { token });
  await db.insert(approvalRequests).values({ id: requestId, module: "projects", kind: "archive", subjectId: requestId, label: "Restore",
    workflowName: "Review", ruleName: "", chain: [{ name: "", groups: [{ roles: [], users: [a.id], need: { kind: "any" } }] }] });
  await refreshApprovalRecipients(db, { requestId });
  const [event] = await db.select().from(notificationEvents).where(eq(notificationEvents.subjectId, requestId));
  const hold = await holdTx(tx => tx.update(notificationEvents).set({ status: "complete", processed: 1 }).where(eq(notificationEvents.id, event!.id)));
  try {
    const retry = db.transaction(tx => resumeSingleRecipient(tx, event!.id, a.id));
    const waiting = await lockWaiters(1, "%notification_events%");
    await hold.commit();
    await retry;
    expect(waiting).toBe(true);
    expect((await db.select().from(notificationEvents).where(eq(notificationEvents.id, event!.id)))[0]!.status).toBe("pending");
  } finally { await hold.rollback(); }
});
