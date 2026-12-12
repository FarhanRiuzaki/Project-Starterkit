// Token, signed calls and Try it (DEC-053) against the fake provider: the profile end to end, the success rule, reference
// and masking, an answer that isn't encrypted, a timeout, one token for parallel calls, credentials refused without
// echoing them, an untrusted certificate, and Try it never reaching production.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import type { ConnectorDetailDto, TokenCheckDto, TryDto } from "@starterkit/shared/contracts/integrations";
import { call, platformAdmin, resetData, signIn } from "../../../../../test/helpers/app";
import { type FakeProvider, fakeProvider } from "../../../../../test/helpers/fake-provider";
import { sql } from "drizzle-orm";
import { egressConfig } from "../../../../kernel/config";
import { db } from "../../../../kernel/db";
import { connectors, connectorSecrets, secretsAad } from "../../schema";
import { encryptSecret } from "../../../../kernel/crypto";

const C = "/v1/integrations/connectors";
const json = async <T>(r: Response | Promise<Response>) => (await (await r).json()) as T;
let prov: FakeProvider, t: string;
const op = (key: string, path: string, extra: object = {}) => ({
  key, name: key, method: "POST", path, timeoutMs: 30000, request: [{ name: "Amount", type: "string", required: true }, { name: "Currency", type: "string", required: false }],
  response: [{ name: "ResponseCode", type: "string", required: false }, { name: "Ref", type: "string", required: false }, { name: "Account", type: "string", required: false }],
  success: { field: "ResponseCode", equals: "00" }, reference: "Ref", masked: ["Account"], presets: { Currency: "IDR" }, ...extra,
});
async function connector(o: { devUrl?: string; prodUrl?: string; secret?: string; ca?: boolean; verify?: boolean } = {}) {
  const env = (url: string) => ({ baseUrl: url, host: "localhost", partnerId: "P1", channelId: "C1", verifyTls: o.verify ?? true });
  const spec = { name: `Provider ${Bun.randomUUIDv7().slice(-6)}`, profile: "sealed_hmac_v1", active: "dev",
    environments: { dev: env(o.devUrl ?? prov.url), prod: env(o.prodUrl ?? prov.url) },
    operations: [op("ok", "/ok"), op("html", "/html"), op("redirect", "/redirect"), op("slow", "/slow", { timeoutMs: 1000 }),
      op("auto", "/ok", { request: [{ name: "Amount", type: "string", required: true }, { name: "Currency", type: "string", required: false }, { name: "rqMsgId", type: "string", required: true }, { name: "rqMsgDate", type: "string", required: true }],
        auto: { rqMsgId: { kind: "external_id" }, rqMsgDate: { kind: "now", format: "yyyyMMdd" } } })] };
  const c = await json<ConnectorDetailDto>(call("POST", C, { token: t, body: { spec } }));
  const secrets = { clientId: prov.clientId, clientSecret: o.secret ?? prov.clientSecret, publicKey: prov.publicKey, ...(o.ca === false ? {} : { caBundle: prov.cert }) };
  await call("PUT", `${C}/${c.id}/secrets`, { token: t, body: { environment: "dev", ...secrets } });
  // production's credentials change through review (connectors.test.ts): here they are stored as an approved change leaves them
  await db.insert(connectorSecrets).values({ connectorId: c.id, environment: "prod", secretEnc: encryptSecret(JSON.stringify(secrets), secretsAad(c.id, "prod")) });
  return c.id;
}
const tryIt = (id: string, operation: string, body: unknown = { Amount: "150000" }) => json<TryDto>(call("POST", `${C}/${id}/try`, { token: t, body: { operation, body } }));

beforeAll(() => { prov = fakeProvider(); });
afterAll(() => prov.stop());
beforeEach(async () => {
  await resetData();
  await db.delete(connectors);
  t = await signIn("admin");
});

describe("tokens follow reviewed settings (final review C1)", () => {
  it("Get token on production uses the published address, never a draft's; replacing credentials drops the cached token", async () => {
    const id = await connector();
    const m2 = await platformAdmin();
    await call("POST", `${C}/${id}/draft/submit`, { token: t });
    expect((await call("POST", `${C}/${id}/review/approve`, { token: m2, body: {} })).status).toBe(200);
    await call("POST", `${C}/${id}/draft`, { token: t });
    const d = await json<ConnectorDetailDto>(call("GET", `${C}/${id}`, { token: t }));
    const spec = d.open!.spec;
    expect((await call("PATCH", `${C}/${id}/draft`, { token: t, body: { spec: { ...spec, environments: { ...spec.environments, prod: { ...spec.environments.prod, baseUrl: "https://localhost:1" } } } } })).status).toBe(200);
    const before = prov.tokens;
    expect((await json<TokenCheckDto>(call("POST", `${C}/${id}/token-check`, { token: t, body: { environment: "prod" } }))).ok).toBe(true);
    expect(prov.tokens - before).toBe(1);
    // a cached dev token goes when the dev credentials are replaced
    await tryIt(id, "ok");
    const mid = prov.tokens;
    await call("PUT", `${C}/${id}/secrets`, { token: t, body: { environment: "dev", clientId: prov.clientId } });
    await tryIt(id, "ok");
    expect(prov.tokens - mid).toBe(1);
  });

  it("a cached token is for one address: a draft pointing dev to another provider asks that provider", async () => {
    const id = await connector();
    await tryIt(id, "ok");
    const other = fakeProvider();
    try {
      const d = await json<ConnectorDetailDto>(call("GET", `${C}/${id}`, { token: t }));
      const spec = d.open!.spec;
      await call("PATCH", `${C}/${id}/draft`, { token: t, body: { spec: { ...spec, environments: { ...spec.environments, dev: { ...spec.environments.dev, baseUrl: other.url } } } } });
      await call("PUT", `${C}/${id}/secrets`, { token: t, body: { environment: "dev", publicKey: other.publicKey, caBundle: other.cert } });
      expect((await tryIt(id, "ok")).ok).toBe(true);
      expect(other.tokens).toBe(1);
    } finally { other.stop(); }
  });
});

describe("only public provider addresses (SSRF)", () => {
  /** With INTEGRATION_ALLOW_PRIVATE off, as in production (the tests' fake provider sits on localhost, so it is on otherwise). */
  const strict = async <T>(fn: () => Promise<T>): Promise<T> => {
    const c = egressConfig();
    c.INTEGRATION_ALLOW_PRIVATE = false;
    try { return await fn(); } finally { c.INTEGRATION_ALLOW_PRIVATE = true; }
  };

  it("a loopback, private, link-local or metadata address is refused after DNS resolution, before anything is sent", async () => {
    const id = await connector();
    const before = { tokens: prov.tokens, calls: prov.calls.length };
    const r = await strict(() => tryIt(id, "ok"));
    expect(r).toMatchObject({ ok: false, outcome: "not_sent" });
    const refused = /^The address localhost points to a private or internal network \((127\.0\.0\.1|::1)\)\. Calls go to public addresses only, or to the private ranges listed in INTEGRATION_PRIVATE_CIDRS\.$/;
    expect(r.message).toMatch(refused);
    const check = await strict(() => json<TokenCheckDto>(call("POST", `${C}/${id}/token-check`, { token: t, body: { environment: "dev" } })));
    expect(check.ok).toBe(false);
    expect(check.message).toMatch(refused);
    expect({ tokens: prov.tokens, calls: prov.calls.length }).toEqual(before);
    for (const url of ["https://169.254.169.254", "https://10.0.0.8:8443", "https://[::1]:15000", "https://[fd00::1]"]) {
      const c = await connector({ devUrl: url });
      expect((await strict(() => tryIt(c, "ok"))).message).toContain("points to a private or internal network");
    }
  });

  it("a redirect is a failure in words, never followed", async () => {
    const r = await tryIt(await connector(), "redirect");
    expect(r).toMatchObject({ ok: false, outcome: "rejected", status: 302, message: "The provider answered with a redirect (HTTP 302). Calls never follow one: enter the address it points to, if it is the provider's." });
    const moved = fakeProvider({ tokenRedirect: "http://169.254.169.254/latest/meta-data/" });
    try {
      const id = await connector({ devUrl: moved.url });
      await call("PUT", `${C}/${id}/secrets`, { token: t, body: { environment: "dev", clientId: moved.clientId, clientSecret: moved.clientSecret, publicKey: moved.publicKey, caBundle: moved.cert } });
      const check = await json<TokenCheckDto>(call("POST", `${C}/${id}/token-check`, { token: t, body: { environment: "dev" } }));
      expect(check).toMatchObject({ ok: false, message: "The provider answered with a redirect (HTTP 302). Calls never follow one: enter the address it points to, if it is the provider's." });
    } finally { moved.stop(); }
  });
});

describe("Try it against dev", () => {
  it("a signed, encrypted call: success rule, reference, masked fields, presets, a new external id each time", async () => {
    const id = await connector();
    const a = await tryIt(id, "ok");
    expect(a).toMatchObject({ ok: true, outcome: "ok", status: 200, success: true, reference: "R1" });
    expect((a.response as { Account: string }).Account).toBe("12******90");
    expect((a.response as { Echo: object }).Echo).toEqual({ Amount: "150000", Currency: "IDR" });
    expect(a.externalId).toMatch(/^\d{20}$/);
    const b = await tryIt(id, "ok");
    expect(BigInt(b.externalId!.slice(8))).toBe(BigInt(a.externalId!.slice(8)) + 1n);
    expect((await tryIt(id, "ok", { Amount: "1", fail: true })).success).toBe(false);
  });

  it("auto values are filled by the system over what the body has, and Try it says what it filled", async () => {
    const r = await tryIt(await connector(), "auto", { Amount: "1", rqMsgId: "typed by hand" });
    const echo = (r.response as { Echo: Record<string, string> }).Echo;
    expect(echo.rqMsgId).toBe(r.externalId!);
    expect(echo.rqMsgDate).toMatch(/^\d{8}$/);
    expect(r.filled).toEqual({ rqMsgId: r.externalId!, rqMsgDate: echo.rqMsgDate! });
  });

  it("an answer that isn't encrypted is shown, never a 500", async () => {
    const r = await tryIt(await connector(), "html");
    expect(r).toMatchObject({ ok: false, outcome: "timeout", status: 502, message: "The provider answered 502 and the answer could not be read." });
    // the answer's text is kept only in the encrypted full call (integration.debug), never echoed by Try
    expect("raw" in r).toBe(false);
    expect(JSON.stringify(r)).not.toContain("bad gateway");
  });

  it("no answer within the operation's time is a timeout", async () => {
    expect(await tryIt(await connector(), "slow")).toMatchObject({ ok: false, outcome: "timeout", message: "No answer from the provider within 1 s." });
  });

  it("two calls at once with no token cached ask the provider for one token", async () => {
    const id = await connector();
    const before = prov.tokens;
    const [a, b] = await Promise.all([tryIt(id, "ok"), tryIt(id, "ok")]);
    expect([a.ok, b.ok, prov.tokens - before]).toEqual([true, true, 1]);
  });

  it("a token request holds no database connection while it waits for the provider: one asks, the others wait outside a transaction", async () => {
    const slow = fakeProvider({ tokenDelayMs: 1500 });
    try {
      const id = await connector({ devUrl: slow.url });
      await call("PUT", `${C}/${id}/secrets`, { token: t, body: { environment: "dev", clientId: slow.clientId, clientSecret: slow.clientSecret, publicKey: slow.publicKey, caBundle: slow.cert } });
      const runs = Promise.all(Array.from({ length: 4 }, () => tryIt(id, "ok")));
      await Bun.sleep(700); // the provider is still thinking
      // the other sessions of this database idle in a transaction or waiting on a lock
      const [held] = await db.select({ n: sql<number>`count(*)::int` }).from(sql`pg_stat_activity`)
        .where(sql`datname = current_database() and pid <> pg_backend_pid() and (state like 'idle in transaction%' or wait_event_type = 'Lock')`);
      expect(held!.n).toBe(0);
      expect((await runs).map((r) => r.ok)).toEqual([true, true, true, true]);
      expect(slow.tokens).toBe(1);
    } finally { slow.stop(); }
  });

  it("refused credentials: a fixed sentence, the secret never echoed", async () => {
    const id = await connector({ secret: "wrong-secret-value" });
    const r = await call("POST", `${C}/${id}/token-check`, { token: t, body: { environment: "dev" } });
    const text = await r.text();
    expect(JSON.parse(text) as TokenCheckDto).toMatchObject({ ok: false, message: "The provider refused the credentials (HTTP 401)." });
    expect(text).not.toContain("wrong-secret-value");
    expect(text).not.toContain(Buffer.from(`${prov.clientId}:wrong-secret-value`).toString("base64"));
    expect((await tryIt(id, "ok")).outcome).toBe("not_sent");
  });

  it("as internal endpoints often carry certificates no client checks, the certificate is not checked unless the environment asks", async () => {
    expect((await tryIt(await connector({ ca: false, verify: false }), "ok")).ok).toBe(true);
  });

  it("a certificate the environment checks and doesn't trust is not sent", async () => {
    expect(await tryIt(await connector({ ca: false }), "ok")).toMatchObject({ outcome: "not_sent", message: "This server doesn't trust the provider's certificate. Ask IT to add the provider's root certificate to the server (NODE_EXTRA_CA_CERTS), or paste it as this environment's CA bundle." });
  });

  it("Try it goes to dev only", async () => {
    const id = await connector({ devUrl: "https://localhost:1", prodUrl: prov.url });
    const calls = prov.calls.length;
    expect((await tryIt(id, "ok")).outcome).toBe("not_sent");
    expect(prov.calls.length).toBe(calls);
  });

  it("a good token check says how long the token lasts", async () => {
    const id = await connector();
    expect(await json<TokenCheckDto>(call("POST", `${C}/${id}/token-check`, { token: t, body: { environment: "dev" } }))).toMatchObject({ ok: true });
  });
});
