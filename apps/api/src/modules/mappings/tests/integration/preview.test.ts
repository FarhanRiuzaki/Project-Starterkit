import { afterEach, beforeEach, expect, it } from "bun:test";
import { call } from "../../../../../test/helpers/app";
import { fixture, scopedUser } from "./fixture";
import { holdTx, lockWaiters } from "../../../../../test/helpers/db";
import { connectorSpaceBindings } from "../../../integrations";
import { rolePermissions } from "../../../rbac";
import { and, eq } from "drizzle-orm";
import { db } from "../../../../kernel/db";
import { spaces } from "../../../spaces";

let f: Awaited<ReturnType<typeof fixture>>;
beforeEach(async () => {
  f = await fixture();
});
afterEach(() => f.provider.stop());
it("previews the authorized sample with source values masked and no token or operation calls", async () => {
  const { path, revision } = await f.create();
  const preview = (subjectId: string) => call("POST", path + "/preview", { token: f.token, body: { subjectId, revision } });
  const r = await preview(f.subjectId);
  expect(r.status).toBe(200);
  expect(await r.json()).toMatchObject({ payload: { account: "••••" }, trace: [{ path: "account", masked: true }] });
  expect((await preview(Bun.randomUUIDv7())).status).toBe(403);
  expect((await preview("invalid-member-id")).status).toBe(403);
  expect([f.provider.tokens, f.provider.calls.length]).toEqual([0, 0]);
});

it("allows a viewer to preview the stored version only and applies the archived-space POST restriction", async () => {
  const { path, revision } = await f.create(),
    user = await scopedUser(f.spaceId, "viewer", ["mapping.view"]);
  const send = (extra: object) =>
    call("POST", path + "/preview", { token: user.token, body: { revision, subjectId: f.subjectId, ...extra } });
  expect((await send({})).status).toBe(200);
  expect((await send({ spec: f.spec })).status).toBe(403);
  expect((await send({ values: { username: "fabricated" } })).status).toBe(400);
  expect((await call("GET", f.url + "/sources?pageSize=25&q=member", { token: user.token })).status).toBe(200);
  const catalog = await (await call("GET", f.url + "/sources?page=2&pageSize=25&q=spaces.member", { token: user.token })).json();
  expect(catalog).toMatchObject({ items: [], total: 1, page: 2 });
  await db.update(spaces).set({ status: "archived" }).where(eq(spaces.id, f.spaceId));
  expect((await send({})).status).toBe(409);
  expect([f.provider.tokens, f.provider.calls.length]).toEqual([0, 0]);
});

it("rechecks unsaved-preview permission after waiting on the connector binding", async () => {
  const { path, revision } = await f.create(),
    actor = await scopedUser(f.spaceId, "viewer", ["mapping.view", "mapping.edit"]);
  const held = await holdTx((tx) =>
    tx
      .select({ id: connectorSpaceBindings.id })
      .from(connectorSpaceBindings)
      .where(eq(connectorSpaceBindings.id, f.binding.id))
      .for("update"),
  );
  try {
    const pending = call("POST", path + "/preview", { token: actor.token, body: { revision, subjectId: f.subjectId, spec: f.spec } });
    expect(await lockWaiters(1, "%for update%")).toBe(true);
    await held.commit((tx) =>
      tx.delete(rolePermissions).where(and(eq(rolePermissions.roleId, actor.role), eq(rolePermissions.permission, "mapping.edit"))),
    );
    expect((await pending).status).toBe(403);
  } finally {
    await held.rollback().catch(() => {});
  }
});
