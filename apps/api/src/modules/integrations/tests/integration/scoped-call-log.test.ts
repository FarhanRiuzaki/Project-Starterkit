import { beforeEach, expect, it } from "bun:test";
import { and, eq, sql } from "drizzle-orm";
import { encryptSecret } from "../../../../kernel/crypto";
import { activity } from "../../../audit";
import { roles, rolePermissions, userRoles } from "../../../rbac";
import { users } from "../../../users";
import { registerMappingCallVisibility } from "../../call-scope";
import * as evidence from "../../index";
import { resolveSession } from "../../../auth";
import { purgeCalls } from "../../call-log";
import { call, resetData, signIn } from "../../../../../test/helpers/app";
import { asAppRole } from "../../../../../test/helpers/app-role";
import { db } from "../../../../kernel/db";
import { spaceMembers, spaces, withSpace } from "../../../spaces";
import { callAad, connectorCalls } from "../../schema";

const spaceId = Bun.randomUUIDv7(), mappingId = Bun.randomUUIDv7(), mappingVersionId = Bun.randomUUIDv7(), executionId = Bun.randomUUIDv7();
const calls = "/v1/integrations/calls";
const base = { connectorId: Bun.randomUUIDv7(), connectorName: "Provider", environment: "dev", method: "POST", host: "fixture", path: "/sample",
  startedAt: new Date(), durationMs: 3, outcome: "ok", origin: { module: "mappings", kind: "test", label: "Fixture", href: null, refId: null } };
const globalId = Bun.randomUUIDv7(), scopedId = Bun.randomUUIDv7();
beforeEach(async () => {
  await resetData();
  await db.insert(spaces).values({ id: spaceId, code: "scope-a", name: "A" });
  await db.insert(connectorCalls).values({ ...base, id: globalId, fullEnc: encryptSecret(JSON.stringify({ request: {}, response: null }), callAad(globalId)) });
  await withSpace({ spaceIds: [spaceId], userId: null }, async tx => {
    await tx.insert(connectorCalls).values({ ...base, operationKey: "send", requestMasked: { subject: "••••" }, fullEnc: encryptSecret(JSON.stringify({ request: { json: "private original" }, response: null }), callAad(scopedId, spaceId)), id: scopedId, spaceId, mappingId, mappingVersionId, executionId });
  });
});

it("the application database role sees only global calls outside a space", async () => {
  await db.transaction(async tx => {
    await asAppRole(tx);
    expect(await tx.select({ id: connectorCalls.id }).from(connectorCalls)).toEqual([{ id: globalId }]);
  });
});

it("an unregistered mapping is hidden even from a Superadmin before aggregation, detail and reveal", async () => {
  const token = await signIn("superadmin");
  const page = await (await call("GET", calls, { token })).json();
  expect(page).toMatchObject({ total: 1, items: [{ id: globalId }] });
  expect(await (await call("GET", calls + "/facets", { token })).json()).toMatchObject({ outcome: { ok: 1 } });
  expect((await call("GET", calls + "/" + scopedId, { token })).status).toBe(404);
  expect((await call("POST", calls + "/" + scopedId + "/reveal", { token })).status).toBe(404);
});

it("requires both current mapping and global evidence grants across list, facets, detail and full reveal", async () => {
  const [actor] = await db.select({ id: users.id }).from(users).where(eq(users.username, "google"));
  const userId = actor!.id, appRole = Bun.randomUUIDv7(), spaceRole = Bun.randomUUIDv7();
  await db.delete(userRoles).where(eq(userRoles.userId, userId));
  await db.insert(roles).values([{ id: appRole, key: appRole, name: "Evidence" }, { id: spaceRole, key: spaceRole, name: "Mapping reader" }]);
  await db.insert(rolePermissions).values([{ roleId: appRole, permission: "integration.view" }, { roleId: appRole, permission: "integration.debug" },
    { roleId: spaceRole, permission: "mapping.view" }]);
  await db.insert(userRoles).values({ userId, roleId: appRole });
  const token = await signIn("google");
  const link = async () => evidence.visibleOperationCallId({ ...(await resolveSession(token))!, client: { ip: "127.0.0.1", ua: "fixture" }, requestId: "link" },
    { spaceId, mappingId, mappingVersionId, executionId }, scopedId);
  const otherId = Bun.randomUUIDv7();
  await withSpace({ spaceIds: [spaceId], userId: null }, async tx => {
    await tx.insert(connectorCalls).values({ ...base, id: otherId, spaceId, mappingId, mappingVersionId: Bun.randomUUIDv7(), executionId });
  });
  const restore = registerMappingCallVisibility((_tx, _user, ref) =>
    sql`${ref.spaceId} = ${spaceId} and ${ref.mappingId} = ${mappingId} and ${ref.mappingVersionId} = ${mappingVersionId}`);
  const read = (url: string) => call("GET", url, { token });
  const reveal = (id: string) => call("POST", calls + "/" + id + "/reveal", { token });
  try {
    expect(await link()).toBeNull();
    expect(await (await read(calls)).json()).toMatchObject({ total: 1, items: [{ id: globalId }] });
    expect((await read(calls + "/" + scopedId)).status).toBe(404);
    expect((await reveal(scopedId)).status).toBe(404);
    expect(await (await read(calls + "/facets")).json()).toMatchObject({ outcome: { ok: 1 } });
    for (const suffix of ["", "/facets", "?format=csv", "/" + scopedId]) expect((await read("/v1/audit/activity" + suffix)).status).toBe(403);
    await db.insert(spaceMembers).values({ userId, spaceId, role: spaceRole });
    expect(await link()).toBe(scopedId);
    expect(await (await read(calls)).json()).toMatchObject({ total: 2 });
    expect(await (await read(calls + "/facets")).json()).toMatchObject({ outcome: { ok: 2 }, environment: { dev: 2 }, origin: { "mappings.test": 2 } });
    expect((await read(calls + "/" + otherId)).status).toBe(404);
    expect((await reveal(otherId)).status).toBe(404);
    expect(await (await read(calls + "/" + scopedId)).json()).toMatchObject({ request: { subject: "••••" }, scope: { spaceId, mappingId, mappingVersionId, executionId } });
    const removeGrant = (permission: string) => db.delete(rolePermissions).where(and(eq(rolePermissions.roleId, appRole), eq(rolePermissions.permission, permission)));
    await removeGrant("integration.debug");
    expect((await reveal(scopedId)).status).toBe(403);
    await db.insert(rolePermissions).values({ roleId: appRole, permission: "integration.debug" });
    expect(await (await reveal(scopedId)).json()).toMatchObject({ request: { json: "private original" } });
    expect(JSON.stringify(await db.select().from(activity).where(eq(activity.action, "integration.call_reveal")))).not.toContain("private original");
    await removeGrant("integration.view");
    expect((await reveal(scopedId)).status).toBe(404);
    expect((await reveal(globalId)).status).toBe(200);
  } finally { restore(); }
});

it("retention clears and deletes scoped evidence through the restricted database role", async () => {
  await withSpace({ spaceIds: [spaceId], userId: null }, async tx => {
    await tx.update(connectorCalls).set({ startedAt: new Date(Date.now() - 31 * 86_400_000) }).where(eq(connectorCalls.id, scopedId));
    await tx.insert(connectorCalls).values({ ...base, id: Bun.randomUUIDv7(), startedAt: new Date(Date.now() - 91 * 86_400_000),
      spaceId, mappingId, mappingVersionId, executionId });
  });
  await db.transaction(async tx => {
    await asAppRole(tx);
    expect(await purgeCalls(tx)).toEqual({ connector_calls: 1, connector_calls_full: 1 });
    await withSpace({ spaceIds: [spaceId], userId: null }, async scoped => {
      expect(await scoped.select({ id: connectorCalls.id, full: connectorCalls.fullEnc }).from(connectorCalls).where(eq(connectorCalls.spaceId, spaceId)))
        .toEqual([{ id: scopedId, full: null }]);
    }, tx);
  });
});
