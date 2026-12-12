// Open API connectors (DEC-053): integration.manage edits, another publishes (a Superadmin their own only by
// override); only the draft's maker saves it; integration.view reads; secrets are encrypted and never answered or
// logged.
import { beforeEach, describe, expect, it } from "bun:test";
import type { Page } from "@starterkit/shared/contracts/common";
import type { ConnectorDetailDto, ConnectorRowDto } from "@starterkit/shared/contracts/integrations";
import { eq, sql } from "drizzle-orm";
import { generateKeyPairSync } from "node:crypto";
import { call, platformAdmin, resetData, signIn } from "../../../../../test/helpers/app";
import { db } from "../../../../kernel/db";
import { activity } from "../../../audit";
import { roles, rolePermissions, userRoles } from "../../../rbac";
import { users } from "../../../users";
import { registerMappingCallVisibility } from "../../call-scope";
import { CallDraft, callsLogged } from "../../call-log";
import { spaces } from "../../../spaces";
import { connectorCircuits, connectors, connectorSecretChanges, connectorSecrets } from "../../schema";

const json = async <T>(r: Response | Promise<Response>) => (await (await r).json()) as T;
const err = async (r: Response) => ((await r.json()) as { error: { code: string; message: string } }).error;
const C = "/v1/integrations/connectors";
const env = { baseUrl: "https://api.provider.local:15000", host: "api.provider.local", partnerId: "P1", channelId: "C1" };
const op = (key: string, extra = 0) => ({
  key, name: `Operation ${key}`, method: "POST", path: "/openapi/v2.0/misc/debit-credit", timeoutMs: 30000,
  request: Array.from({ length: 1 + extra }, (_, i) => ({ name: `Field${i}`, type: "string", maxLength: 40, required: false })),
  response: [{ name: "ResponseCode", type: "string", required: false }], success: { field: "ResponseCode", equals: "00" }, reference: null, masked: [], presets: {},
});
const spec = (name = "Payments API", ops = [op("post")]) => ({ name, profile: "sealed_hmac_v1", active: "dev", environments: { dev: env, prod: env }, operations: ops });
let t: Record<"m1" | "m2" | "sa" | "viewer" | "none", string>;

beforeEach(async () => {
  await resetData();
  await db.delete(connectors);
  // a role with integration.view only, for "google"
  const rid = Bun.randomUUIDv7();
  await db.insert(roles).values({ id: rid, key: rid, name: "Open API reader" });
  await db.insert(rolePermissions).values({ roleId: rid, permission: "integration.view" });
  const [g] = await db.select({ id: users.id }).from(users).where(eq(users.username, "google"));
  await db.insert(userRoles).values({ userId: g!.id, roleId: rid });
  t = { m1: await signIn("admin"), m2: await platformAdmin(), sa: await signIn("superadmin"), viewer: await signIn("google"), none: await signIn("viewer") };
});

const create = (token: string, s = spec()) => json<ConnectorDetailDto>(call("POST", C, { token, body: { spec: s } }));
const publish = async (id: string, maker: string, by: string) => {
  await call("POST", `${C}/${id}/draft/submit`, { token: maker });
  return call("POST", `${C}/${id}/review/approve`, { token: by, body: {} });
};

describe("connectors", () => {
  it("a manager creates, another publishes; a reader reads and can't create; without the permission it's 403", async () => {
    const c = await create(t.m1);
    expect(c.open).toMatchObject({ version: 1, status: "draft" });
    expect((await err(await publish(c.id, t.m1, t.m1))).code).toBe("self_approval");
    expect((await json<ConnectorDetailDto>(call("POST", `${C}/${c.id}/review/approve`, { token: t.m2, body: {} }))).published).toMatchObject({ version: 1 });
    const list = await json<Page<ConnectorRowDto>>(call("GET", C, { token: t.viewer }));
    expect(list.items.map((r) => [r.name, r.published?.version, r.operations, r.active])).toEqual([["Payments API", 1, 1, "dev"]]);
    expect((await call("POST", C, { token: t.viewer, body: { spec: spec("X") } })).status).toBe(403);
    expect((await call("GET", C, { token: t.none })).status).toBe(403);
    expect((await err(await call("POST", C, { token: t.m1, body: { spec: spec("payments API") } }))).code).toBe("duplicate");
  });

  it("a Superadmin publishes their own only by override; only the draft's maker saves it", async () => {
    const c = await create(t.sa);
    expect((await err(await publish(c.id, t.sa, t.sa))).code).toBe("self_approval");
    expect((await json<ConnectorDetailDto>(call("POST", `${C}/${c.id}/review/approve`, { token: t.sa, body: { override: true, comment: "Cutover" } }))).published).toMatchObject({ overrideReason: "Cutover" });
    await call("POST", `${C}/${c.id}/draft`, { token: t.m1 });
    expect((await err(await call("PATCH", `${C}/${c.id}/draft`, { token: t.m2, body: { spec: spec("Payments API", [op("post"), op("status")]) } }))).code).toBe("invalid_state");
  });

  it("only the draft's maker discards it: someone else's draft stays", async () => {
    const c = await create(t.m1);
    const r = await call("POST", `${C}/${c.id}/draft/discard`, { token: t.m2 });
    expect(r.status).toBe(409);
    expect((await err(r)).message).toContain("This draft is Admin User's");
    expect((await json<ConnectorDetailDto>(call("GET", `${C}/${c.id}`, { token: t.m1 }))).open).toMatchObject({ version: 1, status: "draft" });
    const discarded = await call("POST", `${C}/${c.id}/draft/discard`, { token: t.m1 });
    expect(discarded.status).toBe(200);
    expect(discarded.headers.get("content-type")).toContain("application/json");
    expect(await discarded.json()).toBeNull();
    expect((await call("GET", `${C}/${c.id}`, { token: t.m1 })).status).toBe(404);
  });

  it("secrets: replaced per environment, encrypted, never answered or logged", async () => {
    const c = await create(t.m1);
    const r = await call("PUT", `${C}/${c.id}/secrets`, { token: t.m1, body: { environment: "dev", clientSecret: "s3cret-value", clientId: "client-1" } });
    const text = await r.text();
    expect(text).not.toContain("s3cret-value");
    expect((JSON.parse(text) as ConnectorDetailDto).secrets.dev).toEqual({ clientId: true, clientSecret: true, publicKey: false, caBundle: false });
    expect((JSON.parse(text) as ConnectorDetailDto).secrets.prod.clientSecret).toBe(false);
    const [row] = await db.select().from(connectorSecrets).where(eq(connectorSecrets.connectorId, c.id));
    expect(row!.secretEnc).not.toContain("s3cret-value");
    const acts = await db.select({ action: activity.action, after: activity.after }).from(activity).where(eq(activity.targetId, c.id));
    expect(JSON.stringify(acts)).not.toContain("s3cret-value");
    expect(acts.find((a) => a.action === "integration.secrets")?.after).toEqual({ environment: "dev", replaced: ["clientId", "clientSecret"] });
    // a later replace keeps what it doesn't give
    const after = await json<ConnectorDetailDto>(call("PUT", `${C}/${c.id}/secrets`, { token: t.m1, body: { environment: "dev", clientId: "client-2" } }));
    expect(after.secrets.dev.clientSecret).toBe(true);
    expect((await err(await call("PUT", `${C}/${c.id}/secrets`, { token: t.m1, body: { environment: "dev" } }))).message).toBe("Enter at least one value to replace.");
    expect((await err(await call("PUT", `${C}/${c.id}/secrets`, { token: t.m1, body: { environment: "dev", publicKey: "hello" } }))).message).toBe("This isn't a public key. Paste the provider's public key (PEM).");
    const { publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });
    const bare = publicKey.replace(/-----[A-Z ]+-----/g, "").replace(/\s+/g, "");
    expect((await json<ConnectorDetailDto>(call("PUT", `${C}/${c.id}/secrets`, { token: t.m1, body: { environment: "dev", publicKey: bare } }))).secrets.dev.publicKey).toBe(true);
    expect((await call("PUT", `${C}/${c.id}/secrets`, { token: t.viewer, body: { environment: "dev", clientId: "x" } })).status).toBe(403);
  });

  it("production credentials change only through review: one proposes, another approves; development stays direct", async () => {
    const c = await create(t.m1);
    const S = `${C}/${c.id}/secrets`;
    const proposed = await json<ConnectorDetailDto>(call("PUT", S, { token: t.m1, body: { environment: "prod", clientSecret: "prod-s3cret", clientId: "prod-client" } }));
    expect(proposed.secrets.prod).toEqual({ clientId: false, clientSecret: false, publicKey: false, caBundle: false });
    expect(proposed.secretChange).toMatchObject({ environment: "prod", replaced: ["clientId", "clientSecret"], maker: { name: "Admin User" }, reviewBlocked: "You made this change. Another integration manager decides it.", overrideOnly: false });
    expect(await db.$count(connectorSecrets, eq(connectorSecrets.connectorId, c.id))).toBe(0);
    expect(JSON.stringify(await db.select().from(connectorSecretChanges))).not.toContain("prod-s3cret");
    // the maker can't approve; nobody else adds to it; a reject needs a reason
    expect((await err(await call("POST", `${S}/prod/approve`, { token: t.m1, body: {} }))).code).toBe("self_approval");
    expect((await err(await call("PUT", S, { token: t.m2, body: { environment: "prod", clientId: "other" } }))).message).toContain("This change is Admin User's");
    expect((await call("POST", `${S}/prod/reject`, { token: t.m2, body: {} })).status).toBe(400);
    expect((await call("POST", `${S}/dev/approve`, { token: t.m2, body: {} })).status).toBe(404);
    expect((await call("POST", `${S}/prod/approve`, { token: t.viewer, body: {} })).status).toBe(403);
    const done = await json<ConnectorDetailDto>(call("POST", `${S}/prod/approve`, { token: t.m2, body: { comment: "Checked with the provider" } }));
    expect(done.secrets.prod).toEqual({ clientId: true, clientSecret: true, publicKey: false, caBundle: false });
    expect(done.secretChange).toBeNull();
    // development: at once, as before
    expect((await json<ConnectorDetailDto>(call("PUT", S, { token: t.m1, body: { environment: "dev", clientId: "dev-client" } }))).secrets.dev.clientId).toBe(true);
    const acts = (await db.select({ action: activity.action, after: activity.after }).from(activity).where(eq(activity.targetId, c.id)).orderBy(activity.at, activity.id)).filter((a) => a.action.startsWith("integration.secrets"));
    expect(acts.map((a) => a.action)).toEqual(["integration.secrets_submit", "integration.secrets", "integration.secrets"]);
    expect(acts[1]!.after).toEqual({ environment: "prod", replaced: ["clientId", "clientSecret"], comment: "Checked with the provider" });
    expect(JSON.stringify(acts)).not.toContain("prod-s3cret");
  });

  it("a production credentials change: rejected with a reason, discarded by its maker only, a Superadmin's own approved only by override", async () => {
    const c = await create(t.m1);
    const S = `${C}/${c.id}/secrets`;
    await call("PUT", S, { token: t.m1, body: { environment: "prod", clientId: "a" } });
    expect((await json<ConnectorDetailDto>(call("POST", `${S}/prod/reject`, { token: t.m2, body: { comment: "Wrong client" } }))).secretChange).toBeNull();
    await call("PUT", S, { token: t.m1, body: { environment: "prod", clientId: "b" } });
    expect((await err(await call("POST", `${S}/prod/discard`, { token: t.m2 }))).code).toBe("invalid_state");
    expect((await json<ConnectorDetailDto>(call("POST", `${S}/prod/discard`, { token: t.m1 }))).secretChange).toBeNull();
    await call("PUT", S, { token: t.sa, body: { environment: "prod", clientId: "c" } });
    expect((await err(await call("POST", `${S}/prod/approve`, { token: t.sa, body: {} }))).code).toBe("self_approval");
    expect((await json<ConnectorDetailDto>(call("POST", `${S}/prod/approve`, { token: t.sa, body: { override: true, comment: "Provider rotated it tonight" } }))).secrets.prod.clientId).toBe(true);
    const acts = (await db.select({ action: activity.action, after: activity.after }).from(activity).where(eq(activity.targetId, c.id)).orderBy(activity.at, activity.id)).filter((a) => a.action.startsWith("integration.secrets"));
    expect(acts.map((a) => a.action)).toEqual(["integration.secrets_submit", "integration.secrets_reject", "integration.secrets_submit", "integration.secrets_discard", "integration.secrets_submit", "integration.secrets"]);
    expect(acts.at(-1)!.after).toMatchObject({ override: "Provider rotated it tonight" });
  });

  it("turned off with a reason, then on again", async () => {
    const c = await create(t.m1);
    expect((await err(await call("POST", `${C}/${c.id}/disable`, { token: t.m1, body: { reason: " " } }))).code).toBe("bad_request");
    const off = await json<ConnectorDetailDto>(call("POST", `${C}/${c.id}/disable`, { token: t.m1, body: { reason: "Provider incident" } }));
    expect(off.disabled).toMatchObject({ reason: "Provider incident" });
    expect((await json<ConnectorDetailDto>(call("POST", `${C}/${c.id}/enable`, { token: t.m1 }))).disabled).toBeNull();
  });

});

describe("the connectors list: the link of the active environment", () => {
  it("summarizes only authorized operation results in the active environment, independently of the shared breaker", async () => {
    const c = await create(t.m1);
    await publish(c.id, t.m1, t.m2);
    const spaceId = Bun.randomUUIDv7();
    await db.insert(spaces).values({ id: spaceId, code: "bound", name: "Bound" });
    const scope = { spaceId, mappingId: Bun.randomUUIDv7(), mappingVersionId: Bun.randomUUIDv7(), executionId: Bun.randomUUIDv7() };
    const link = async (token: string) => (await json<Page<ConnectorRowDto>>(call("GET", C, { token }))).items[0]!.link;
    const logResult = async (failed: boolean, scoped: boolean, options: { env?: "prod"; token?: boolean; editorTry?: boolean } = {}) => {
      const origin = options.editorTry ? { module: "integrations", kind: "try" } : { module: "fixture", kind: "execute" };
      new CallDraft({ connectorId: c.id, env: options.env ?? "dev", operationKey: options.token ? null : "post", method: "POST", path: "/send", baseUrl: "",
        meta: { scope: scoped ? scope : undefined, connectorVersion: 1, connectorName: "Fixture", actorId: null,
          origin: { ...origin, label: "Fixture", href: null, refId: null } } }).finish({
        outcome: failed ? "timeout" : "ok", httpStatus: failed ? null : 200, message: failed ? "Fixture timed out." : "Fixture answered.",
      });
      await callsLogged();
    };
    const restore = registerMappingCallVisibility(() => sql`true`);
    try {
      await logResult(false, true);
      await db.insert(connectorCircuits).values({ connectorId: c.id, environment: "dev", failures: 0 });
      expect(await link(t.viewer)).toEqual({ state: "none", failures: 0 });
      expect(await link(t.sa)).toEqual({ state: "answered", failures: 0 });
      await logResult(true, true);
      await db.update(connectorCircuits).set({ failures: 1 });
      expect(await link(t.viewer)).toEqual({ state: "none", failures: 0 });
      expect(await link(t.sa)).toEqual({ state: "failing", failures: 1 });

      await logResult(false, false);
      expect(await link(t.viewer)).toEqual({ state: "answered", failures: 0 });
      await logResult(true, false);
      await logResult(true, false);
      await logResult(false, true);
      await logResult(false, false, { env: "prod" });
      await logResult(false, false, { token: true });
      await logResult(false, false, { editorTry: true });
      expect(await link(t.sa)).toEqual({ state: "answered", failures: 0 });
      expect(await link(t.viewer)).toEqual({ state: "failing", failures: 2 });
      for (let i = 0; i < 3; i++) await logResult(true, false);
      expect(await link(t.viewer)).toEqual({ state: "paused", failures: 0 });
    } finally { restore(); }
  });
});
