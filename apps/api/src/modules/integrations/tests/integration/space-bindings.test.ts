import { afterAll, beforeAll, beforeEach, expect, it } from "bun:test";
import { eq, sql } from "drizzle-orm";
import type { ConnectorBindingDto, ConnectorSpec } from "@starterkit/shared/contracts/integrations";
import { fakeProvider, type FakeProvider } from "../../../../../test/helpers/fake-provider";
import { rolePermissions, roles, userRoles } from "../../../rbac";
import { users } from "../../../users";
import { resolveSession } from "../../../auth";
import { encryptSecret } from "../../../../kernel/crypto";
import { connectorCircuits } from "../../schema";
import { callsLogged } from "../../call-log";
import * as integrations from "../../index";
import { call, resetData, signIn } from "../../../../../test/helpers/app";
import { db } from "../../../../kernel/db";
import { spaceMembers, spaces } from "../../../spaces";
import { connectorCalls, connectorSecrets, connectors, connectorVersions, secretsAad } from "../../schema";

const spaceId = Bun.randomUUIDv7(), connectorId = Bun.randomUUIDv7(), versionId = Bun.randomUUIDv7();
const url = `/v1/spaces/${spaceId}/integration-bindings`;
const op = { key: "send", name: "Send", method: "POST", path: "/ok", timeoutMs: 5000,
  request: [{ name: "fixed", type: "string", required: true }, { name: "account", type: "string", required: false }], response: [{ name: "Echo", type: "object", required: false }], success: null, reference: null,
  presets: { fixed: "fixture-private-setting" }, masked: [], auto: {} };
let token: string, provider: FakeProvider;
beforeAll(() => { provider = fakeProvider(); });
afterAll(() => provider.stop());
beforeEach(async () => {
  await callsLogged();
  await resetData();
  await db.insert(spaces).values({ id: spaceId, code: "map-a", name: "A" });
  await db.insert(connectors).values({ id: connectorId, name: "Fixture" });
  const dev = { baseUrl: provider.url, host: "localhost", partnerId: "P", channelId: "C", verifyTls: false, tokenPath: "/oauth/token" };
  await db.insert(connectorSecrets).values({ connectorId, environment: "dev", secretEnc: encryptSecret(JSON.stringify({
    clientId: provider.clientId, clientSecret: provider.clientSecret, publicKey: provider.publicKey,
  }), secretsAad(connectorId, "dev")) });
  await db.insert(connectorVersions).values({ id: versionId, connectorId, version: 1, status: "published",
    spec: { name: "Fixture", active: "prod", profile: "sealed_hmac_v1", environments: { dev, prod: {} }, operations: [op] } });
  token = await signIn("superadmin");
});

it("grants development by default and projects fixed fields without their values", async () => {
  const res = await call("POST", url, { token, body: { connectorId, operationKeys: ["send"] } });
  expect(res.status).toBe(201);
  const page = await (await call("GET", url, { token })).json();
  expect(page).toMatchObject({ items: [{ connectorId, environments: ["dev"], operations: [{ key: "send", connectorVersionId: versionId,
    fields: { targets: [{ path: "fixed", mode: "fixed" }, { path: "account", mode: "mapped" }] } }] }] });
  expect(JSON.stringify(page)).not.toContain("fixture-private-setting");
});

it("pins UUID, fingerprint, grants and environment before either token or operation dispatch", async () => {
  const res = await call("POST", url, { token, body: { connectorId, operationKeys: ["send"] } });
  const binding = await res.json() as ConnectorBindingDto;
  const ctx = { ...(await resolveSession(token))!, client: { ip: "127.0.0.1", ua: "fixture" }, requestId: "bound" };
  const scope = { spaceId, mappingId: Bun.randomUUIDv7(), mappingVersionId: Bun.randomUUIDv7(), executionId: Bun.randomUUIDv7() };
  const before = [provider.tokens, provider.calls.length];
  let fences = 0;
  const id = Bun.randomUUIDv7();
  const command = { ctx, ...scope, bindingId: binding.id, expectedConnectorVersionId: versionId, expectedSchemaHash: binding.operations[0]!.schemaHash,
    environment: "dev" as const, operationKey: "send", body: { account: "source-private-1234" }, maskedTargetPaths: ["account"],
    origin: { module: "mappings", kind: "test", refId: scope.executionId, label: "Fixture", href: null },
    operationCallId: id, beforeDispatch: async () => { fences++; } };
  const restore = integrations.registerMappingCallVisibility(() => sql`true`);
  try {
    await expect(integrations.callBoundOperation({ ...command, operationCallId: "missing-uuid" })).rejects.toMatchObject({ code: "bad_request" });
    await expect(integrations.callBoundOperation({ ...command, environment: "prod" })).rejects.toMatchObject({ code: "forbidden" });
    await expect(integrations.callBoundOperation({ ...command, expectedSchemaHash: "0".repeat(64) })).rejects.toMatchObject({ code: "invalid_state" });
    await expect(integrations.callBoundOperation({ ...command, expectedConnectorVersionId: Bun.randomUUIDv7() })).rejects.toMatchObject({ code: "invalid_state" });
    await call("PATCH", url + "/" + binding.id, { token, body: { enabled: false } });
    await expect(integrations.callBoundOperation(command)).rejects.toMatchObject({ code: "forbidden" });
    expect([provider.tokens, provider.calls.length]).toEqual(before);
    expect(fences).toBe(0);
    await call("PATCH", url + "/" + binding.id, { token, body: { enabled: true } });
    await expect(integrations.callBoundOperation({ ...command, beforeDispatch: async () => { throw new Error("fixture refused dispatch"); } })).rejects.toThrow("fixture refused dispatch");
    expect([provider.tokens, provider.calls.length]).toEqual(before);
    const blockedId = Bun.randomUUIDv7();
    await db.insert(connectorCircuits).values({ connectorId, environment: "dev", openUntil: new Date(Date.now() + 60_000) });
    const blocked = await integrations.callBoundOperation({ ...command, operationCallId: blockedId, beforeDispatch: async () => {} });
    expect(blocked.outcome).toBe("not_sent");
    expect([provider.tokens, provider.calls.length]).toEqual(before);
    await callsLogged();
    expect(await db.select({ outcome: connectorCalls.outcome }).from(connectorCalls).where(eq(connectorCalls.id, blockedId))).toEqual([{ outcome: "not_sent" }]);
    await db.delete(connectorCircuits).where(eq(connectorCircuits.connectorId, connectorId));
    // Replace the published version in the fence transaction to observe what the transport consumes after commit.
    const result = await integrations.callBoundOperation({ ...command, beforeDispatch: async tx => {
      await command.beforeDispatch();
      const [prior] = await tx.update(connectorVersions).set({ status: "retired" }).where(eq(connectorVersions.id, versionId)).returning();
      const previous = prior!.spec as ConnectorSpec;
      await tx.insert(connectorVersions).values({ id: Bun.randomUUIDv7(), connectorId, version: 2, status: "published",
        spec: { ...previous, operations: previous.operations.map(op => ({ ...op, path: "/different-destination" })) } });
    } });
    await expect(integrations.callBoundOperation(command)).rejects.toMatchObject({ code: "invalid_state" });
    expect(result).toMatchObject({ operationCallId: id, outcome: "ok" });
    expect(fences).toBe(1);
    expect(provider.calls.at(-1)).toBe("/ok");
    await callsLogged();
    const evidence = (await db.select().from(connectorCalls).where(eq(connectorCalls.executionId, scope.executionId))).filter(row => row.id !== blockedId);
    expect(evidence).toHaveLength(2);
    for (const row of evidence) expect(row).toMatchObject({ ...scope, environment: "dev", connectorVersion: 1 });
    const sent = evidence.find(r => r.operationKey === "send")!;
    expect(sent.id).toBe(id);
    expect(evidence.find(r => r.operationKey === null)?.id).not.toBe(id);
    expect(sent.requestMasked).toMatchObject({ account: "••••" });
    expect(JSON.stringify([sent.requestMasked, sent.responseMasked])).not.toContain("source-private-1234");
  } finally { restore(); }
});

it("separates binding administration from mapping readers and rechecks membership on every mutation", async () => {
  const [account] = await db.select({ id: users.id }).from(users).where(eq(users.username, "google"));
  const userId = account!.id, rid = Bun.randomUUIDv7(), sid = Bun.randomUUIDv7();
  const reader = await signIn("google");
  await db.delete(userRoles).where(eq(userRoles.userId, userId));
  await db.insert(roles).values([{ id: rid, key: rid, name: "Connector manager" }, { id: sid, key: sid, name: "Mapping viewer" }]);
  await db.insert(rolePermissions).values([{ roleId: rid, permission: "integration.manage" }, { roleId: sid, permission: "mapping.view" }]);
  await db.insert(userRoles).values({ userId, roleId: rid });
  const create = () => call("POST", url, { token: reader, body: { connectorId, operationKeys: ["send"] } });
  expect((await create()).status).toBe(403);
  await db.insert(spaceMembers).values({ spaceId, userId, role: sid });
  expect((await call("GET", url, { token: reader })).status).toBe(200);
  expect((await create()).status).toBe(403);
  await db.delete(spaceMembers).where(eq(spaceMembers.userId, userId));
  await db.insert(spaceMembers).values({ spaceId, userId, role: "space_admin" });
  expect((await call("GET", url, { token: reader })).status).toBe(403);
  expect((await call("GET", url + "/admin", { token: reader })).status).toBe(200);
  const created = await create();
  expect(created.status).toBe(201);
  const { id } = await created.json() as ConnectorBindingDto;
  expect((await call("PATCH", url + "/" + id, { token: reader, body: { environments: ["dev", "prod"] } })).status).toBe(200);
  await db.delete(userRoles).where(eq(userRoles.userId, userId));
  expect((await call("DELETE", url + "/" + id, { token: reader })).status).toBe(403);
  expect((await call("DELETE", url + "/" + id, { token })).status).toBe(200);
});

it("fingerprints the public operation structure independently of fixed values", () => {
  const original = { ...op, method: "POST" as const, request: [{ name: "fixed", type: "string" as const, required: true }], response: [] };
  const hash = integrations.operationSchemaHash(original);
  expect(integrations.operationSchemaHash({ ...original, presets: { fixed: "different-private-value" } })).toBe(hash);
  expect(integrations.operationSchemaHash({ ...original, request: [{ ...original.request[0]!, maxLength: 17 }] })).not.toBe(hash);
});

async function observedEvidence(configure: (op: ConnectorSpec["operations"][number]) => void, body: Record<string, unknown>, maskedTargetPaths: string[]) {
  const [version] = await db.select().from(connectorVersions).where(eq(connectorVersions.id, versionId));
  const spec = version!.spec as ConnectorSpec;
  configure(spec.operations[0]!);
  await db.update(connectorVersions).set({ spec }).where(eq(connectorVersions.id, versionId));
  const binding = await (await call("POST", url, { token, body: { connectorId, operationKeys: ["send"] } })).json() as ConnectorBindingDto;
  const reader = await signIn("google");
  const readerId = (await resolveSession(reader))!.user.id;
  const role = Bun.randomUUIDv7();
  await db.insert(roles).values({ id: role, key: role, name: "Ordinary evidence reader" });
  await db.insert(rolePermissions).values([{ roleId: role, permission: "integration.view" }, { roleId: role, permission: "mapping.view" }]);
  await db.insert(userRoles).values({ userId: readerId, roleId: role });
  await db.insert(spaceMembers).values({ userId: readerId, role, spaceId });
  const id = Bun.randomUUIDv7(), ctx = { ...(await resolveSession(token))!, client: { ip: "127.0.0.1", ua: "fixture" }, requestId: "evidence" };
  const restore = integrations.registerMappingCallVisibility(() => sql`true`);
  try {
    const result = await integrations.callBoundOperation({ ctx, spaceId, mappingId: Bun.randomUUIDv7(), mappingVersionId: Bun.randomUUIDv7(),
      executionId: Bun.randomUUIDv7(), operationCallId: id, bindingId: binding.id, operationKey: "send",
      expectedConnectorVersionId: versionId, expectedSchemaHash: binding.operations[0]!.schemaHash, body, environment: "dev", maskedTargetPaths,
      origin: { module: "fixture", kind: "test", label: "Redaction", refId: null, href: null }, beforeDispatch: async () => {} });
    await callsLogged();
    const log = "/v1/integrations/calls";
    const page = await (await call("GET", log, { token: reader })).json() as { items: { id: string; code: string | null }[] };
    const detail = await (await call("GET", log + "/" + id, { token: reader })).json() as { code: string | null; externalId: string | null; request: Record<string, unknown>; response: Record<string, unknown> };
    expect((await call("POST", log + "/" + id + "/reveal", { token: reader })).status).toBe(403);
    const full = await (await call("POST", log + "/" + id + "/reveal", { token })).json() as { request: { json: string }; response: { json: Record<string, unknown> } };
    return { result, listed: page.items.find(row => row.id === id)!, detail, full };
  } finally { restore(); }
}

it("evaluates success on raw provider data and derives ordinary list and detail codes from the masked response", async () => {
  const { result, listed, detail, full } = await observedEvidence(operation => {
    operation.response.push({ name: "ResponseCode", type: "string", required: true });
    operation.masked = ["ResponseCode"];
    operation.success = { field: "ResponseCode", equals: "00" };
  }, {}, []);
  expect(result.success).toBe(true);
  expect(detail.response.ResponseCode).toBe("**");
  expect([listed.code, detail.code]).toEqual(["**", "**"]);
  expect(full.response.json.ResponseCode).toBe("00");
});

it("fully masks declared empty, null and generated values and omits provider keys that contain private data", async () => {
  const { detail, full } = await observedEvidence(operation => {
    operation.request.push(...["empty", "unknown", "serial", "generated"].map(name => ({ name, type: "string" as const, required: false, nullable: true })));
    operation.auto = { generated: { kind: "external_id" } };
  }, { empty: "", unknown: null, serial: "54321", publicFields: { numeric: 54321, "record-54321-end": { secret: "nested" }, keep: "visible" } },
  ["empty", "unknown", "serial", "generated"]);
  expect(detail.request).toMatchObject({ empty: "••••", unknown: "••••", serial: "••••", generated: "••••" });
  const echo = detail.response.Echo as { publicFields: Record<string, unknown>; generated: string };
  expect(echo.publicFields).toEqual({ numeric: "••••", keep: "visible" });
  expect(echo.generated).toBe("••••");
  expect(detail.response.ExternalId).toBe("••••");
  expect(detail.externalId).toBe("••••");
  expect(JSON.parse(full.request.json)).toMatchObject({ empty: "", unknown: null, serial: "54321", publicFields: { numeric: 54321 } });
  expect(full.response.json.Echo).toMatchObject({ generated: full.response.json.ExternalId, publicFields: { "record-54321-end": { secret: "nested" } } });
});

it("an interleaved second administrator cannot restore revoked production access from an old binding form", async () => {
  const manager = await signIn("google"), userId = (await resolveSession(manager))!.user.id;
  const role = Bun.randomUUIDv7();
  await db.insert(roles).values({ id: role, key: role, name: "Second binding manager" });
  await db.insert(rolePermissions).values({ roleId: role, permission:"integration.manage" });
  await db.insert(userRoles).values({ userId,roleId:role });
  await db.insert(spaceMembers).values({ userId,spaceId,role:"space_admin" });
  const [version]=await db.select().from(connectorVersions).where(eq(connectorVersions.id,versionId));
  const spec=version!.spec as ConnectorSpec;
  await db.update(connectorVersions).set({spec:{...spec,operations:[...spec.operations,{...spec.operations[0]!,key:"other",name:"Other"}]}}).where(eq(connectorVersions.id,versionId));
  const config={enabled:true,environments:["dev","prod"],operationKeys:["send","other"]};
  const create=await call("POST",url,{token,body:{...config,connectorId}});
  expect(create.status).toBe(201);
  const {id}=await create.json() as ConnectorBindingDto;
  const get=async(actor:string)=>(await (await call("GET",url+"/admin",{token:actor})).json() as {items:ConnectorBindingDto[]}).items[0]!;
  expect(await get(manager)).toMatchObject(config);
  expect((await call("PATCH",url+"/"+id,{token,body:{environments:["dev"]}})).status).toBe(200);
  const stale=await call("PATCH",url+"/"+id,{token:manager,body:{expected:config,operationKeys:["send"],environments:["dev","prod"],enabled:true}});
  expect(stale.status).toBe(409);
  expect(await get(manager)).toMatchObject({enabled:true,environments:["dev"],operationKeys:["send","other"]});
  expect((await call("PATCH",url+"/"+id,{token:manager,body:{expected:{...config,environments:["dev"],operationKeys:["other","send"]},operationKeys:["send"]}})).status).toBe(200);
  expect(await get(token)).toMatchObject({enabled:true,environments:["dev"],operationKeys:["send"]});
});
