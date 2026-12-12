import { afterEach, beforeEach, expect, it } from "bun:test";
import { call } from "../../../../../test/helpers/app";
import { fixture, scopedUser } from "./fixture";
import { and, eq } from "drizzle-orm";
import { db } from "../../../../kernel/db";
import { connectorVersions } from "../../../integrations";
import { fanoutNotification, notificationEvents } from "../../../notifications";
import { users } from "../../../users";
import { spaceMembers } from "../../../spaces";
import { rolePermissions } from "../../../rbac";

let f: Awaited<ReturnType<typeof fixture>>;
beforeEach(async () => {
  f = await fixture();
});
afterEach(() => f.provider.stop());
it("checks the draft revision, freezes submission and requires an explicit reason to publish one's own version", async () => {
  const { path, revision } = await f.create();
  const request = (method: string, suffix: string, body: unknown) => call(method, path + suffix, { token: f.token, body });
  const changed = { ...f.spec, fields: { account: { kind: "field", key: "name", transforms: [] } } };
  expect((await request("PATCH", "", { revision, spec: changed })).status).toBe(200);
  expect((await request("PATCH", "", { revision, spec: f.spec })).status).toBe(409);
  expect((await request("POST", "/submit", { revision: 2, subjectId: f.subjectId })).status).toBe(200);
  expect((await request("PATCH", "", { revision: 3, spec: f.spec })).status).toBe(409);
  expect((await request("POST", "/review/approve", { revision: 3 })).ok).toBe(false);
  expect((await request("POST", "/review/approve", { revision: 3, override: true, comment: "Reviewed the local fixture" })).status).toBe(
    200,
  );
});

it("allows incomplete drafts, rejects broken samples and refuses a changed connector publication even with the same schema", async () => {
  const { path } = await f.create(),
    post = (revision: number) => call("POST", path + "/submit", { token: f.token, body: { revision, subjectId: f.subjectId } });
  const save = (revision: number, spec: object) => call("PATCH", path, { token: f.token, body: { revision, spec } });
  expect((await save(1, { ...f.spec, fields: {} })).status).toBe(200);
  expect((await post(2)).status).toBe(400);
  expect((await save(2, { ...f.spec, source: { ...f.spec.source, version: 17 } })).status).toBe(409);
  expect((await save(2, f.spec)).status).toBe(200);
  expect((await post(3)).status).toBe(200);
  const [old] = await db
    .update(connectorVersions)
    .set({ status: "retired" })
    .where(eq(connectorVersions.id, f.connectorVersionId))
    .returning();
  await db.insert(connectorVersions).values({ ...old!, id: Bun.randomUUIDv7(), version: 2, status: "published" });
  expect(
    (await call("POST", path + "/review/approve", { token: f.token, body: { revision: 4, override: true, comment: "Reviewed" } })).status,
  ).toBe(409);
  expect(await (await call("GET", path, { token: f.token })).json()).toMatchObject({ status: "in_review", revision: 4 });
  expect([f.provider.tokens, f.provider.calls.length]).toEqual([0, 0]);
});
it("requires a different ordinary publisher and hides review notifications immediately after its grant is revoked", async () => {
  const maker = await scopedUser(f.spaceId, "viewer", ["mapping.view", "mapping.edit", "mapping.publish"]);
  const reviewer = await scopedUser(f.spaceId, "google", ["mapping.view", "mapping.publish"]);
  const r = await call("POST", f.url, { token: maker.token, body: { name: "Review fixture", spec: f.spec } });
  const entry = (await r.json()) as { id: string; versions: { id: string }[] };
  expect(r.status).toBe(201);
  const path = f.url + "/" + entry.id + "/versions/" + entry.versions[0]!.id;
  expect((await call("POST", path + "/submit", { token: maker.token, body: { revision: 1, subjectId: f.subjectId } })).status).toBe(200);
  const approve = (token: string) =>
    call("POST", path + "/review/approve", { token, body: { revision: 2, override: true, comment: "Checked" } });
  expect((await approve(maker.token)).status).toBe(409);
  const [event] = await db.select().from(notificationEvents).where(eq(notificationEvents.type, "mapping.review"));
  expect(event!.recipientIds).toContain(reviewer.userId);
  expect(event!.recipientIds).not.toContain(maker.userId);
  await fanoutNotification(db, { eventId: event!.id, spaceId: f.spaceId });
  const hasReview = async () =>
    ((await (await call("GET", "/v1/notifications", { token: reviewer.token })).json()) as { items: { type: string }[] }).items.some(
      (i) => i.type === "mapping.review",
    );
  expect(await hasReview()).toBe(true);
  expect((await approve(reviewer.token)).status).toBe(200);
  await db.delete(rolePermissions).where(and(eq(rolePermissions.roleId, reviewer.role), eq(rolePermissions.permission, "mapping.publish")));
  expect(await hasReview()).toBe(false);
});

it("submits a review for 5,001 eligible publishers and preserves each recipient exactly once", async () => {
  const publisher = await scopedUser(f.spaceId, "viewer", ["mapping.view", "mapping.publish"]);
  const ids = [publisher.userId];
  for (let batch = 0; batch < 10; batch++) {
    const members = Array.from({ length: 500 }, () => ({ id: Bun.randomUUIDv7() }));
    await db.insert(users).values(members.map(({ id }) => ({ id, name: "Mapping reviewer", username: id, email: id + "@example.test" })));
    await db.insert(spaceMembers).values(members.map(({ id }) => ({ spaceId: f.spaceId, userId: id, role: publisher.role })));
    ids.push(...members.map((m) => m.id));
  }
  const draft = await f.create();
  const response = await call("POST", draft.path + "/submit", { token: f.token, body: { revision: 1, subjectId: f.subjectId } });
  expect(response.status).toBe(200);
  expect(await (await call("GET", draft.path, { token: f.token })).json()).toMatchObject({ status: "in_review", revision: 2 });
  const events = await db
    .select()
    .from(notificationEvents)
    .where(and(eq(notificationEvents.type, "mapping.review"), eq(notificationEvents.subjectId, draft.mappingId)));
  expect(events.flatMap((e) => e.recipientIds).sort()).toEqual(ids.sort());
  expect(new Set(events.map((e) => e.eventKey)).size).toBe(events.length);
}, 30_000);
