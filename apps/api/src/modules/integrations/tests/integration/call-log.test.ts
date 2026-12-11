// The connector call log (DEC-053): every outbound call is one row written by the
// transport after the call, with the caller's origin and actor; a call that never left is a not-sent row; no row, no
// full call and no activity entry holds the client secret, the Basic credential or a whole access token.
import { afterAll, beforeAll, beforeEach, describe, expect, it, spyOn } from "bun:test";
import type { ConnectorDetailDto } from "@starterkit/shared/contracts/integrations";
import { asc, eq } from "drizzle-orm";
import { call, resetData, signIn } from "../../../../../test/helpers/app";
import { type FakeProvider, fakeProvider } from "../../../../../test/helpers/fake-provider";
import * as crypto from "../../../../kernel/crypto";
import { decryptSecret, encryptSecret } from "../../../../kernel/crypto";
import { db } from "../../../../kernel/db";
import { activity } from "../../../audit";
import { rolePermissions, roles, userRoles } from "../../../rbac";
import { users } from "../../../users";
import { callsLogged, purgeCalls } from "../../call-log";
import { callAad, connectorCalls, connectorCircuits, connectors, connectorSecrets, connectorTokens, connectorVersions, secretsAad, tokenAad } from "../../schema";
import { callOperation } from "../../service";

const C = "/v1/integrations/connectors";
const json = async <T>(r: Response | Promise<Response>) => (await (await r).json()) as T;
let prov: FakeProvider, t: string, adminId: string;
const op = { key: "post", name: "Post to GL", method: "POST", path: "/ok?b=2&a=1", timeoutMs: 5000, request: [{ name: "Amount", type: "string", required: true }, { name: "Account", type: "string", required: false }],
  response: [{ name: "ResponseCode", type: "string", required: false }, { name: "Ref", type: "string", required: false }, { name: "Account", type: "string", required: false }],
  success: { field: "ResponseCode", equals: "00" }, reference: "Ref", masked: ["Account"], presets: {}, auto: {} };

/** A connector through the API (draft, dev and prod secrets), as the Try panel and Check token use it. */
async function apiConnector(o: { url?: string; secret?: string; path?: string } = {}) {
  const env = { baseUrl: o.url ?? prov.url, host: "localhost", partnerId: "P1", channelId: "C1", verifyTls: false };
  const ops = [{ ...op, path: o.path ?? op.path }];
  const c = await json<ConnectorDetailDto>(call("POST", C, { token: t, body: { spec: { name: `Provider ${Bun.randomUUIDv7().slice(-6)}`, profile: "sealed_hmac_v1", active: "dev", environments: { dev: env, prod: env }, operations: ops } } }));
  await call("PUT", `${C}/${c.id}/secrets`, { token: t, body: { environment: "dev", clientId: prov.clientId, clientSecret: o.secret ?? prov.clientSecret, publicKey: prov.publicKey } });
  return c.id;
}
const rows = async () => { await callsLogged(); return db.select().from(connectorCalls).orderBy(asc(connectorCalls.startedAt), asc(connectorCalls.id)); };
/** Everything stored about the calls, the full calls decrypted, as one text. */
const stored = async () => (await rows()).map((r) => JSON.stringify(r) + (r.fullEnc ? decryptSecret(r.fullEnc, callAad(r.id)) : "")).join("\n");
const basic = () => Buffer.from(`${prov.clientId}:${prov.clientSecret}`).toString("base64");

/** A provider whose token endpoint answers `text` as it is (its own JSON spelling, `\/` included). */
const tokenEndpoint = (tokenAnswer: string) => fakeProvider({ tokenAnswer });
/** `s` in every spelling a stored text could hold: as is, JSON-escaped, with `\/`, and that escaped once more. */
function spellings(s: string): string[] {
  const esc = (x: string) => JSON.stringify(x).slice(1, -1), slash = (x: string) => x.replaceAll("/", "\\/");
  return [s, esc(s), slash(esc(s)), esc(slash(esc(s)))];
}

beforeAll(() => { prov = fakeProvider(); });
afterAll(() => prov.stop());
beforeEach(async () => {
  await resetData();
  await db.delete(connectors);
  t = await signIn("admin");
  adminId = (await db.select({ id: users.id }).from(users).where(eq(users.username, "admin")))[0]!.id;
});

describe("the transport writes one row per call", () => {
  it("Try: a token row and an operation row, origin integrations/try, actor the user, the version tried", async () => {
    const id = await apiConnector();
    await call("POST", `${C}/${id}/try`, { token: t, body: { operation: "post", body: { Amount: "150000", Account: "1234567890" } } });
    const [token, sent] = await rows();
    expect(token).toMatchObject({ connectorId: id, connectorVersion: 1, environment: "dev", operationKey: null, method: "POST", path: "/oauth/token", outcome: "ok", httpStatus: 200, attempt: 1, actorId: adminId });
    expect(sent).toMatchObject({ operationKey: "post", method: "POST", path: "/ok", outcome: "ok", httpStatus: 200, code: "00", attempt: 1, actorId: adminId, onBehalfOf: null });
    expect(sent!.host).toMatch(/^localhost:\d+$/);
    expect(sent!.origin).toEqual({ module: "integrations", kind: "try", refId: id, label: "Post to GL", href: `/integrations/${id}` });
    expect(token!.origin).toEqual(sent!.origin);
    expect(sent!.externalId).toMatch(/^\d{20}$/);
    expect(sent!.requestMasked).toEqual({ Amount: "150000", Account: "12******90" });
    expect((sent!.responseMasked as { Account: string }).Account).toBe("12******90");
    // the full call: headers as sent (the bearer's last 8 only), the plain and the sealed body, the answer raw and decrypted
    const full = JSON.parse(decryptSecret(sent!.fullEnc!, callAad(sent!.id))) as { request: { url: string; headers: Record<string, string>; json: string; body: string }; response: { status: number; headers: Record<string, string>; raw: string; json: { Account: string } } };
    expect(full.request.headers.Authorization).toMatch(/^Bearer ….{8}$/);
    expect(Object.keys(full.request.headers)).toEqual(expect.arrayContaining(["X-SIGNATURE", "X-TIMESTAMP", "X-EXTERNAL-ID", "X-PARTNER-ID", "CHANNEL-ID", "X-CREDENTIAL-KEY"]));
    expect(JSON.parse(full.request.json)).toEqual({ Amount: "150000", Account: "1234567890" });
    expect(full.request.body).toMatch(/^[A-Za-z0-9+/]+=*$/);
    expect(full.request.url).toEndWith("/ok?b=2&a=1");
    expect(full.response.status).toBe(200);
    expect(full.response.json.Account).toBe("1234567890");
    expect(full.response.raw).toMatch(/^[A-Za-z0-9+/]+=*$/);
    // the token call: a hidden Basic credential, the token's last 8
    const tf = JSON.parse(decryptSecret(token!.fullEnc!, callAad(token!.id))) as { request: { headers: Record<string, string> }; response: { json: { access_token: string } } };
    expect(tf.request.headers.Authorization).toBe("Basic (hidden)");
    expect(tf.response.json.access_token).toMatch(/^….{8}$/);
    expect((token!.responseMasked as { access_token: string }).access_token).toMatch(/^….{8}$/);
  });

  it("a cached token makes no token call: the second Try writes one row", async () => {
    const id = await apiConnector();
    for (let i = 0; i < 2; i++) await call("POST", `${C}/${id}/try`, { token: t, body: { operation: "post", body: { Amount: "1" } } });
    expect((await rows()).map((r) => r.operationKey)).toEqual([null, "post", "post"]);
  });

  it("Check token: one token row, origin integrations/token_check, actor the user", async () => {
    const id = await apiConnector();
    await call("POST", `${C}/${id}/token-check`, { token: t, body: { environment: "dev" } });
    const all = await rows();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ operationKey: null, outcome: "ok", actorId: adminId, connectorVersion: 1 });
    expect(all[0]!.origin).toEqual({ module: "integrations", kind: "token_check", refId: id, label: "Check token", href: `/integrations/${id}` });
  });

  it("a call that never left (no address) is a not-sent row", async () => {
    const id = await apiConnector({ url: "" });
    await call("POST", `${C}/${id}/try`, { token: t, body: { operation: "post", body: { Amount: "1" } } });
    const all = await rows();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ operationKey: "post", outcome: "not_sent", httpStatus: null, message: "Enter this environment's address first.", host: "", path: "/ok" });
  });

  it("refused credentials: the token row is rejected, the operation not sent; no secret, Basic credential or whole token is stored", async () => {
    const id = await apiConnector({ secret: "wrong-secret-value" });
    await call("POST", `${C}/${id}/try`, { token: t, body: { operation: "post", body: { Amount: "1" } } });
    const all = await rows();
    // in either order: the token request counts from its fetch, the operation that never left from when it began
    expect(all.map((r) => [r.operationKey, r.outcome, r.httpStatus])).toEqual(expect.arrayContaining([[null, "rejected", 401], ["post", "not_sent", null]]));
    expect(all).toHaveLength(2);
    const text = await stored();
    expect(text).not.toContain("wrong-secret-value");
    expect(text).not.toContain(Buffer.from(`${prov.clientId}:wrong-secret-value`).toString("base64"));
  });

  it("no row, full call or activity entry holds the client secret, the Basic credential or the whole token", async () => {
    const id = await apiConnector();
    await call("POST", `${C}/${id}/try`, { token: t, body: { operation: "post", body: { Amount: "1" } } });
    await call("POST", `${C}/${id}/token-check`, { token: t, body: { environment: "dev" } });
    const [cached] = await db.select().from(connectorTokens).where(eq(connectorTokens.connectorId, id));
    const whole = decryptSecret(cached!.tokenEnc!, tokenAad(id, "dev"));
    const text = await stored() + JSON.stringify(await db.select().from(activity));
    for (const secret of [prov.clientSecret, basic(), whole]) expect(text).not.toContain(secret);
    expect(text).toContain(whole.slice(-8));
  });
});

describe("what a token call keeps", () => {
  it("a token the provider wrote with \\/ is in no row, full call or activity entry, in any spelling", async () => {
    const whole = `ab/cd/ef/${Bun.randomUUIDv7()}/gh`;
    const srv = tokenEndpoint(`{"access_token":"${whole.replaceAll("/", "\\/")}","expires_in":300}`);
    try {
      const id = await apiConnector({ url: srv.url });
      await call("POST", `${C}/${id}/token-check`, { token: t, body: { environment: "dev" } });
      const all = await rows();
      expect(all.map((r) => r.outcome)).toEqual(["ok"]);
      const text = await stored() + JSON.stringify(await db.select().from(activity));
      for (const form of spellings(whole)) expect(text).not.toContain(form);
      const full = JSON.parse(decryptSecret(all[0]!.fullEnc!, callAad(all[0]!.id))) as { response: { raw: string } };
      expect(JSON.parse(full.response.raw)).toEqual({ access_token: `…${whole.slice(-8)}`, expires_in: 300 });
    } finally { srv.stop(); }
  });

  it("a token answer keeps token_type, expires_in, scope and the token's last 8, nothing else", async () => {
    const srv = tokenEndpoint(JSON.stringify({ access_token: "tok-0123456789abcdef", expires_in: 300, token_type: "Bearer", scope: "openid", refresh_token: "refresh-secret-value", id_token: "id-token-value", session_state: "state-value" })); // gitleaks:allow (a made-up token: the test proves only its last 8 are kept)
    try {
      const id = await apiConnector({ url: srv.url });
      await call("POST", `${C}/${id}/token-check`, { token: t, body: { environment: "dev" } });
      const [r] = await rows();
      const kept = { access_token: "…89abcdef", expires_in: 300, token_type: "Bearer", scope: "openid" };
      expect(r!.responseMasked).toEqual(kept);
      expect((JSON.parse(decryptSecret(r!.fullEnc!, callAad(r!.id))) as { response: { json: unknown } }).response.json).toEqual(kept);
      const text = await stored();
      for (const s of ["refresh-secret-value", "id-token-value", "state-value"]) expect(text).not.toContain(s);
    } finally { srv.stop(); }
  });

  it("a token that came but couldn't be cached is still a row", async () => {
    const id = await apiConnector();
    const enc = spyOn(crypto, "encryptSecret").mockImplementationOnce(() => { throw new Error("cache down"); });
    try {
      await call("POST", `${C}/${id}/token-check`, { token: t, body: { environment: "dev" } });
    } finally { enc.mockRestore(); }
    const all = await rows();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ operationKey: null, httpStatus: 200 });
  });
});

describe("an answer that couldn't be read", () => {
  it("is masked as unreadable with its length; its text is only in the full call", async () => {
    const id = await apiConnector({ path: "/html" });
    await call("POST", `${C}/${id}/try`, { token: t, body: { operation: "post", body: { Amount: "1" } } });
    const sent = (await rows()).find((r) => r.operationKey === "post")!;
    expect(sent).toMatchObject({ outcome: "timeout", httpStatus: 502 });
    expect(sent.responseMasked).toEqual({ raw: "(not shown: answer not readable)", length: "<html>bad gateway</html>".length });
    expect((JSON.parse(decryptSecret(sent.fullEnc!, callAad(sent.id))) as { response: { raw: string } }).response.raw).toBe("<html>bad gateway</html>");
  });
});

describe("the call log outlives its connector", () => {
  it("a connector that goes (its only draft discarded) keeps its calls, with its id and name as they were", async () => {
    const id = await apiConnector();
    await call("POST", `${C}/${id}/try`, { token: t, body: { operation: "post", body: { Amount: "1" } } });
    await callsLogged();
    const [{ name }] = (await db.select({ name: connectors.name }).from(connectors).where(eq(connectors.id, id))) as [{ name: string }];
    expect((await call("POST", `${C}/${id}/draft/discard`, { token: t })).status).toBe(200);
    const left = await rows();
    expect(left).toHaveLength(2);
    expect(left.every((r) => r.connectorId === id && r.connectorName === name)).toBe(true);
    const page = await json<{ items: { connector: { id: string; name: string } }[] }>(call("GET", "/v1/integrations/calls", { token: t }));
    expect(page.items.map((r) => r.connector)).toEqual([{ id, name }, { id, name }]);
    expect((await call("GET", `/v1/integrations/calls/${left[0]!.id}`, { token: t })).status).toBe(200);
  });
});

describe("callOperation: another module's call", () => {
  /** A published connector whose live version's active environment is dev, with its secrets. */
  async function liveConnector(url = prov.url) {
    const cid = Bun.randomUUIDv7();
    const env = { baseUrl: url, host: "localhost", partnerId: "P1", channelId: "C1", tokenPath: "/oauth/token", verifyTls: false };
    await db.insert(connectors).values({ id: cid, name: "Provider" });
    await db.insert(connectorVersions).values({ id: Bun.randomUUIDv7(), connectorId: cid, version: 3, status: "published", spec: { name: "Provider", profile: "sealed_hmac_v1", active: "dev", environments: { dev: env, prod: env }, operations: [op] } });
    await db.insert(connectorSecrets).values({ connectorId: cid, environment: "dev", secretEnc: encryptSecret(JSON.stringify({ clientId: prov.clientId, clientSecret: prov.clientSecret, publicKey: prov.publicKey }), secretsAad(cid, "dev")) });
    return cid;
  }
  const origin = { module: "projects", kind: "sync", refId: "p-1", label: "Sync · Apollo", href: "/projects/p-1" };

  it("calls the live version's operation, logs the caller's origin, the system as actor on behalf of the person", async () => {
    const cid = await liveConnector();
    const r = await callOperation({ connectorId: cid, operationKey: "post", body: { Amount: "1" }, origin, actorId: null, onBehalfOf: adminId });
    expect(r).toMatchObject({ outcome: "ok", success: true, reference: "R1" });
    const all = await rows();
    expect(all.map((x) => x.operationKey)).toEqual([null, "post"]);
    for (const x of all) {
      expect(x).toMatchObject({ actorId: null, onBehalfOf: adminId, attempt: 1, connectorVersion: 3, environment: "dev" });
      expect(x.origin).toEqual(origin);
    }
  });

  it("a connector turned off or an unknown operation is not sent and makes no call", async () => {
    const cid = await liveConnector();
    expect((await callOperation({ connectorId: cid, operationKey: "nope", body: {}, origin, actorId: null })).outcome).toBe("not_sent");
    await db.update(connectors).set({ disabledAt: new Date(), disabledReason: "Incident" });
    expect(await callOperation({ connectorId: cid, operationKey: "post", body: {}, origin, actorId: null })).toMatchObject({ outcome: "not_sent", message: "This connector is turned off: Incident" });
    expect(await rows()).toEqual([]);
  });

  it("5 transport failures in a row pause the environment for 60 s; calls then are not sent", async () => {
    const cid = await liveConnector("https://localhost:1");
    for (let i = 0; i < 5; i++) expect((await callOperation({ connectorId: cid, operationKey: "post", body: { Amount: "1" }, origin, actorId: null })).outcome).toBe("not_sent");
    const [k] = await db.select().from(connectorCircuits).where(eq(connectorCircuits.connectorId, cid));
    expect(k!.openUntil!.getTime()).toBeGreaterThan(Date.now());
    const before = (await rows()).length;
    expect((await callOperation({ connectorId: cid, operationKey: "post", body: {}, origin, actorId: null })).message).toBe("The provider is unreachable: calls paused for 60 s.");
    expect((await rows()).length).toBe(before);
  });
});

describe("GET /v1/integrations/calls, its facets and one call; POST …/reveal", () => {
  const L = "/v1/integrations/calls";
  type Row = typeof connectorCalls.$inferInsert;
  let A: string, B: string, viewer: string;
  const origin = (kind: string, label: string) => ({ module: kind === "sync" ? "projects" : "integrations", kind, refId: null, label, href: null });
  const row = (o: Partial<Row> = {}, id = o.id ?? Bun.randomUUIDv7()): Row => ({
    id, connectorId: A, connectorName: o.connectorId === B ? "Provider B" : "Provider A", connectorVersion: 1, environment: "dev", operationKey: "post", method: "POST", host: "prov.local", path: "/ok", startedAt: new Date(), durationMs: 120,
    outcome: "ok", httpStatus: 200, code: "00", message: "The provider answered.", externalId: null, requestMasked: { Account: "12******90" }, responseMasked: { ResponseCode: "00" },
    fullEnc: encryptSecret(JSON.stringify({ request: { method: "POST", url: "https://prov.local/ok", headers: { Authorization: "Bearer …a1b2c3d4" }, json: "{\"Account\":\"1234567890\"}", body: "c2VhbGVk" }, response: null }), callAad(id)),
    origin: origin("try", "Post to GL"), actorId: adminId, ...o,
  });
  const page = <T>(q = "", token = t) => json<{ items: T[]; total: number; page: number; pageSize: number }>(call("GET", `${L}${q}`, { token }));
  const ids = async (q: string) => (await page<{ id: string }>(q)).items.map((r) => r.id).sort();

  beforeEach(async () => {
    [A, B] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()];
    await db.insert(connectors).values([{ id: A, name: "Provider A" }, { id: B, name: "Provider B" }]);
    const spec = (name: string) => ({ name, profile: "sealed_hmac_v1", active: "dev", environments: {}, operations: [op] });
    await db.insert(connectorVersions).values([{ id: Bun.randomUUIDv7(), connectorId: A, version: 1, status: "published", spec: spec("Provider A") }, { id: Bun.randomUUIDv7(), connectorId: B, version: 1, status: "published", spec: spec("Provider B") }]);
    // a role with integration.view only, for "google"
    const rid = Bun.randomUUIDv7();
    await db.insert(roles).values({ id: rid, key: rid, name: "Open API reader" });
    await db.insert(rolePermissions).values({ roleId: rid, permission: "integration.view" });
    const [g] = await db.select({ id: users.id }).from(users).where(eq(users.username, "google"));
    await db.insert(userRoles).values({ userId: g!.id, roleId: rid });
    viewer = await signIn("google");
  });

  it("pages newest first, 15 by default; the row names the connector, the operation, the origin and who", async () => {
    await db.insert(connectorCalls).values(Array.from({ length: 20 }, (_, i) => row({ startedAt: new Date(Date.now() - i * 1000) })));
    const p1 = await page<{ id: string; startedAt: string }>("", viewer);
    expect([p1.items.length, p1.total, p1.pageSize]).toEqual([15, 20, 15]);
    expect(p1.items[0]!.startedAt > p1.items[1]!.startedAt).toBe(true);
    expect(p1.items[0]).toMatchObject({ connector: { name: "Provider A" }, operation: { key: "post", name: "Post to GL" }, actor: { id: adminId }, onBehalfOf: null, full: true, origin: origin("try", "Post to GL") });
    expect((await page("?page=2", viewer)).items).toHaveLength(5);
    expect(JSON.stringify(p1)).not.toContain("fullEnc");
  });

  it("filters: range, connector, environment, outcome, origin and search; facets count the other filters", async () => {
    const old = row({ startedAt: new Date(Date.now() - 3 * 86_400_000) });
    const b = row({ connectorId: B, environment: "prod", outcome: "rejected", httpStatus: 401, operationKey: null, path: "/realms/x/token" });
    const sent = row({ origin: origin("sync", "Sync · P1-2"), outcome: "timeout", externalId: "20261124000000000042", actorId: null });
    await db.insert(connectorCalls).values([old, b, sent, row()]);
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
    expect((await ids(`?from=${today}&to=${today}`)).length).toBe(3);
    expect(await ids(`?connector=${B}`)).toEqual([b.id]);
    expect(await ids("?environment=prod")).toEqual([b.id]);
    expect(await ids("?outcome=rejected&outcome=timeout")).toEqual([b.id, sent.id].sort());
    expect(await ids("?origin=projects.sync")).toEqual([sent.id]);
    expect(await ids("?q=000042")).toEqual([sent.id]);
    expect(await ids("?q=realms")).toEqual([b.id]);
    expect(await ids("?q=P1-2")).toEqual([sent.id]);
    const f = await json<Record<string, Record<string, number>>>(call("GET", `${L}/facets?outcome=ok`, { token: viewer }));
    expect(f.outcome).toEqual({ ok: 2, rejected: 1, timeout: 1 });
    expect(f.environment).toEqual({ dev: 2 });
    expect(f.origin).toEqual({ "integrations.try": 2 });
    // a token row names no operation
    expect((await page<{ operation: unknown }>(`?connector=${B}`)).items[0]!.operation).toBeNull();
  });

  it("a bad filter is 400 before the session is read; a reader without integration.view is 403", async () => {
    expect((await call("GET", `${L}?outcome=bogus`)).status).toBe(400);
    expect((await call("GET", `${L}?origin=Not%20a%20key`)).status).toBe(400);
    expect((await call("GET", L, { token: await signIn("viewer") })).status).toBe(403);
  });

  it("one call answers its masked request and response, never the full call; an unknown or bad id is 404", async () => {
    const r = row();
    await db.insert(connectorCalls).values(r);
    const d = await json<{ request: unknown; response: unknown }>(call("GET", `${L}/${r.id}`, { token: viewer }));
    expect(d).toMatchObject({ id: r.id, request: { Account: "12******90" }, response: { ResponseCode: "00" } });
    expect(JSON.stringify(d)).not.toContain("1234567890");
    expect((await call("GET", `${L}/${Bun.randomUUIDv7()}`, { token: viewer })).status).toBe(404);
    expect((await call("GET", `${L}/nope`, { token: viewer })).status).toBe(404);
  });

  it("reveal needs integration.debug, answers the full call and writes one activity entry without its content", async () => {
    const r = row();
    await db.insert(connectorCalls).values(r);
    const before = (await db.select().from(activity)).length;
    expect((await call("POST", `${L}/${r.id}/reveal`, { token: viewer })).status).toBe(403);
    expect((await db.select().from(activity)).length).toBe(before);
    const sa = await signIn("superadmin");
    const yes = await call("POST", `${L}/${r.id}/reveal`, { token: sa });
    expect(yes.status).toBe(200);
    expect(await yes.json()).toMatchObject({ id: r.id, request: { json: "{\"Account\":\"1234567890\"}", headers: { Authorization: "Bearer …a1b2c3d4" } }, response: null });
    const entries = await db.select().from(activity).where(eq(activity.action, "integration.call_reveal"));
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ actorName: "Super Admin", targetType: "connector_call", targetId: r.id });
    expect(JSON.stringify(entries[0])).not.toContain("1234567890");
    expect((await call("POST", `${L}/${Bun.randomUUIDv7()}/reveal`, { token: sa })).status).toBe(404);
  });

  it("a call whose full request and response were cleared can't be revealed (409) and writes no entry", async () => {
    const r = row({ fullEnc: null });
    await db.insert(connectorCalls).values(r);
    expect((await call("POST", `${L}/${r.id}/reveal`, { token: await signIn("superadmin") })).status).toBe(409);
    expect(await db.select().from(activity).where(eq(activity.action, "integration.call_reveal"))).toHaveLength(0);
  });
});

describe("retention (purgeCalls, run by the janitor)", () => {
  it("clears the full call after 30 days and deletes the row after 90", async () => {
    const cid = Bun.randomUUIDv7();
    await db.insert(connectors).values({ id: cid, name: "Provider" });
    const at = (days: number, id: string) => ({ id, connectorId: cid, connectorName: "Provider", environment: "dev", method: "POST", host: "h", path: "/p", startedAt: new Date(Date.now() - days * 86_400_000),
      durationMs: 1, outcome: "ok", fullEnc: encryptSecret("{}", callAad(id)), origin: { module: "integrations", kind: "try", refId: null, label: "x", href: null } });
    const [fresh, month, old] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()];
    await db.insert(connectorCalls).values([at(1, fresh), at(31, month), at(91, old)]);
    expect(await purgeCalls(db)).toEqual({ connector_calls: 1, connector_calls_full: 1 });
    const left = await db.select({ id: connectorCalls.id, full: connectorCalls.fullEnc }).from(connectorCalls);
    expect(left.map((r) => [r.id, r.full !== null]).sort()).toEqual([[fresh, true], [month, false]].sort());
  });
});
