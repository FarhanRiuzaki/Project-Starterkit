import { beforeEach, expect, it } from "bun:test";
import { call, resetData, signIn } from "../../../../../test/helpers/app";

beforeEach(resetData);
it("the inbox is private and validates filters before authentication", async () => {
  expect((await call("GET", "/v1/notifications")).status).toBe(401);
  expect((await call("GET", "/v1/notifications?state=invalid")).status).toBe(400);
  const token = await signIn("viewer");
  const summary = await call("GET", "/v1/notifications/summary", { token });
  expect(summary.status).toBe(200);
  expect(await summary.json()).toMatchObject({ unread: 0, capped: false });
  expect((await call("GET", "/v1/notifications/not-a-uuid", { token })).status).toBe(404);
});

import { and, eq } from "drizzle-orm";
import { db } from "../../../../kernel/db";
import { resolveSession, type Ctx } from "../../../auth";
import { roles, rolePermissions } from "../../../rbac";
import { notify } from "../../publish";
import { fanoutNotification } from "../../worker";
import { notificationEvents as events, notificationItems as items } from "../../schema";
import type { NotificationDto, NotificationSummaryDto } from "@starterkit/shared/contracts/notifications";
import type { WorkflowDetailDto } from "@starterkit/shared/contracts/workflows";
import type { Page } from "@starterkit/shared/contracts/common";

const json = async <T>(r: Promise<Response>) => (await (await r).json()) as T;
async function workflow() {
  const maker = await signIn("admin"), checker = await signIn("twofa");
  const w = await json<WorkflowDetailDto>(call("POST", "/v1/workflows", { token: maker, body: { spec: { name: `Review ${Bun.randomUUIDv7()}`, levels: [{ name: "Review", groups: [{ roles: ["Admin"], users: [], need: { kind: "any" } }] }] } } }));
  expect((await call("POST", `/v1/workflows/${w.id}/draft/submit`, { token: maker })).status).toBe(200);
  const [event] = await db.select().from(events).where(eq(events.subjectId, w.id));
  expect(event).toBeDefined();
  return { maker, checker, w, event: event! };
}
const list = (token: string, state = "all") => json<Page<NotificationDto>>(call("GET", `/v1/notifications?state=${state}`, { token }));
const summary = (token: string) => json<NotificationSummaryDto>(call("GET", "/v1/notifications/summary", { token }));

it("workflow fanout is retry-safe, private, permission-aware and supplies versioned read/archive actions", async () => {
  const { maker, checker, event } = await workflow();
  const input = { eventId: event.id, spaceId: null };
  await Promise.all([fanoutNotification(db, input), fanoutNotification(db, input)]);
  const page = await list(checker);
  expect(page.items).toHaveLength(1);
  const item = page.items[0]!;
  expect(item.title).toBe("Workflow needs review");
  expect((await list(maker)).items).toHaveLength(0);
  expect((await summary(checker)).unread).toBe(1);
  expect((await call("GET", `/v1/notifications/${item.id}`, { token: maker })).status).toBe(404);
  expect((await call("PATCH", `/v1/notifications/${item.id}`, { token: maker, body: { action: "read", version: 1 } })).status).toBe(404);
  const mutate = (action: string, version: number) => call("PATCH", `/v1/notifications/${item.id}`, { token: checker, body: { action, version } });
  expect((await mutate("read", 1)).status).toBe(200);
  expect((await mutate("read", 1)).status).toBe(200);
  expect((await mutate("unread", 1)).status).toBe(409);
  expect((await summary(checker)).unread).toBe(0);
  expect((await mutate("unread", 2)).status).toBe(200);
  expect((await mutate("archive", 3)).status).toBe(200);
  expect((await summary(checker)).unread).toBe(0);
  expect((await list(checker, "archived")).items).toHaveLength(1);
  expect((await mutate("restore", 4)).status).toBe(200);
  const [admin] = await db.select().from(roles).where(eq(roles.name, "Admin"));
  await db.delete(rolePermissions).where(and(eq(rolePermissions.roleId, admin!.id), eq(rolePermissions.permission, "workflow.manage")));
  expect((await summary(checker)).unread).toBe(0);
  expect((await list(checker)).items).toHaveLength(0);
  expect((await call("GET", `/v1/notifications/${item.id}`, { token: checker })).status).toBe(404);
});

it("mark all read is recipient-bound and never consumes notifications delivered after its snapshot", async () => {
  const first = await workflow();
  await fanoutNotification(db, { eventId: first.event.id, spaceId: null });
  const before = await summary(first.checker);
  const second = await workflow();
  await fanoutNotification(db, { eventId: second.event.id, spaceId: null });
  expect((await summary(first.checker)).unread).toBe(2);
  expect((await call("POST", "/v1/notifications/read-all", { token: first.maker, body: { snapshot: before.snapshot } })).status).toBe(400);
  const read = await call("POST", "/v1/notifications/read-all", { token: first.checker, body: { snapshot: before.snapshot } });
  expect(await read.json()).toEqual({ changed: 1 });
  expect((await summary(first.checker)).unread).toBe(1);
  expect((await call("POST", "/v1/notifications/read-all", { token: first.checker, body: { snapshot: "forged" } })).status).toBe(400);
});

it("event publication rolls back atomically and deduplicates by immutable event key", async () => {
  const { maker, w } = await workflow();
  const auth = await resolveSession(maker);
  const ctx: Ctx = { ...auth!, client: { ip: "unknown", ua: "test" }, requestId: Bun.randomUUIDv7() };
  const input = { type: "workflow.published", eventKey: "atomic", subjectId: w.id, payload: { name: w.name, makerId: ctx.user.id, version: 1 } };
  await expect(db.transaction(async tx => { await notify(tx, ctx, input); throw new Error("rollback"); })).rejects.toThrow("rollback");
  expect(await db.select().from(events).where(eq(events.eventKey, "atomic"))).toHaveLength(0);
  const both = await Promise.all([db.transaction(tx => notify(tx, ctx, input)), db.transaction(tx => notify(tx, ctx, input))]);
  expect(both.filter(r => r.created)).toHaveLength(1);
  expect(both[0]!.id).toBe(both[1]!.id);
  await expect(db.transaction(tx => notify(tx, ctx, { ...input, payload: { ...input.payload, name: "Changed" } }))).rejects.toMatchObject({ code: "duplicate" });
  await fanoutNotification(db, { eventId: both[0]!.id, spaceId: null });
  expect((await list(maker)).items[0]?.title).toBe("Workflow published");
  await db.update(events).set({ schemaVersion: 99 }).where(eq(events.id, both[0]!.id));
  expect((await list(maker)).items).toHaveLength(0);
  expect(await db.select().from(items).where(eq(items.eventId, both[0]!.id))).toHaveLength(1);
});

it("motion preferences persist with compare-and-set, and invalid updates change nothing", async () => {
  const token = await signIn("viewer");
  const value = await json<Record<string, unknown>>(call("GET", "/v1/notifications/preferences", { token }));
  expect(value.animateBell).toBe(true);
  const update = { ...value, animateBell: false };
  expect((await call("PUT", "/v1/notifications/preferences", { token, body: update })).status).toBe(200);
  expect((await call("PUT", "/v1/notifications/preferences", { token, body: update })).status).toBe(409);
  expect((await call("PUT", "/v1/notifications/preferences", { token, body: { ...update, timeZone: "wrong" } })).status).toBe(400);
  expect((await json<Record<string, unknown>>(call("GET", "/v1/notifications/preferences", { token }))).animateBell).toBe(false);
});

import { sql } from "drizzle-orm";
import { z } from "zod";
import { asAppRole } from "../../../../../test/helpers/app-role";
import { spaceMembers, spaces, withSpace } from "../../../spaces";
import { registerNotifications } from "../../registry";

it("space notifications enforce RLS as the application role and skip recipients whose membership was revoked", async () => {
  const token = await signIn("admin"), viewer = await signIn("viewer");
  const a = (await resolveSession(token))!, b = (await resolveSession(viewer))!;
  const ctx: Ctx = { ...a, client: { ip: "unknown", ua: "test" }, requestId: Bun.randomUUIDv7() };
  const spaceId = Bun.randomUUIDv7();
  await db.insert(spaces).values({ id: spaceId, name: "Notification scope", code: `n-${spaceId.slice(-8)}` });
  await db.insert(spaceMembers).values([{ spaceId, userId: a.user.id, role: "space_admin" }, { spaceId, userId: b.user.id, role: "maker" }]);
  registerNotifications([{ type: "test.space_inbox", version: 1, module: "test", category: "activity", email: false,
    schema: z.object({ message: z.string() }), audience: async () => [a.user.id, b.user.id], visible: () => sql`true`,
    render: event => ({ title: "Space update", body: (event.payload as { message: string }).message, href: null }) }]);
  const published = await withSpace({ spaceIds: [spaceId], userId: a.user.id }, tx => notify(tx, ctx, {
    type: "test.space_inbox", eventKey: "space-event", subjectId: spaceId, spaceId, payload: { message: "A scoped update" },
  }));
  await db.delete(spaceMembers).where(and(eq(spaceMembers.spaceId, spaceId), eq(spaceMembers.userId, b.user.id)));
  await db.transaction(async tx => { await asAppRole(tx); await fanoutNotification(tx, { eventId: published.id, spaceId }); });
  expect(await db.select().from(items).where(eq(items.eventId, published.id))).toHaveLength(1);
  expect(await withSpace({ spaceIds: [], userId: a.user.id }, async tx => {
    await asAppRole(tx); return tx.select().from(items).where(eq(items.eventId, published.id));
  })).toHaveLength(0);
  expect(await withSpace({ spaceIds: [spaceId], userId: a.user.id }, async tx => {
    await asAppRole(tx); return tx.select().from(items).where(eq(items.eventId, published.id));
  })).toHaveLength(1);
});

it("uses app actions for worker visibility checks even when global roles carry scoped delegation grants", async () => {
  const actor = (await resolveSession(await signIn("admin")))!;
  expect(actor.grantablePermissions.has("member.manage")).toBe(true);
  const ctx: Ctx = { ...actor, client: { ip: "unknown", ua: "test" }, requestId: Bun.randomUUIDv7() };
  registerNotifications([{ type: "test.delegation", version: 1, module: "test", category: "activity", email: false,
    schema: z.object({}), audience: async () => [actor.user.id], visible: who => sql`${who.perms.has("member.manage")}`,
    render: () => ({ title: "Update", body: "Changed", href: null }) }]);
  const event = await db.transaction(tx => notify(tx, ctx, { type: "test.delegation", eventKey: "delegation", subjectId: actor.user.id, payload: {} }));
  await fanoutNotification(db, { eventId: event.id, spaceId: null });
  expect(await db.select().from(items).where(eq(items.eventId, event.id))).toHaveLength(0);
});
