import { expect, it } from "vitest";
import { buildPayload, mappingTargets, parseTarget, previewPayload, type MappingSample } from "./mapping";
import { MappingSpec, type MappingTarget, type ValueSource } from "./contracts/mappings";
import type { OpField } from "./integrations";

const ref = { key: "spaces.member", version: 1 };
const sample: MappingSample = {
  ...ref, fields: [
    { key: "name", type: "text", label: "Name", sensitive: false },
    { key: "login", type: "text", label: "Username", sensitive: true },
    { key: "amount", type: "text", label: "Amount", sensitive: false, money: { currency: "USD", exponent: 2 } },
  ], values: { name: " Alice ", login: "private-alice", amount: "900719925474099301" }
};
const operation = { connectorVersionId: "00000000-0000-4000-8000-000000000001", bindingId: "00000000-0000-4000-8000-000000000002", schemaHash: "a".repeat(64), operationKey: "send" };
const spec = (fields: Record<string, ValueSource>, lookups: MappingSpec["lookups"] = []): MappingSpec =>
  ({ schemaVersion: 1, source: ref, operation, fields, lookups });
const target = (path: string, props: Partial<MappingTarget> = {}): MappingTarget =>
  ({ path, type: "string", required: true, nullable: false, masked: false, mode: "mapped", ...props });
const field = (key: string): Extract<ValueSource, { kind: "field" }> => ({ kind: "field", key, transforms: [] });
const op = (targets: MappingTarget[]) => ({ targets, objects: [] });
const build = (value: ValueSource, props: Partial<MappingTarget> = {}, s = sample) =>
  buildPayload(spec({ value }), s, op([target("value", props)]));

it("builds only declared nested leaves using an ordered transform chain", () => {
  const f = { ...field("name"), transforms: [{ kind: "trim" }, { kind: "upper" }] } as const;
  const fields = { targets: [target("person.name")], objects: [{ path: "person", required: true }] };
  expect(buildPayload(spec({ "person.name": { ...f, transforms: [...f.transforms] } }), sample, fields)).toMatchObject({ ok: true, payload: { person: { name: "ALICE" } } });
  expect(buildPayload(spec({}), sample, fields)).toMatchObject({ ok: false, problems: [{ path: "person.name" }] });
  expect(build(field("name"), { maxLength: 2 })).toMatchObject({ ok: false, problems: [{ code: "max_length" }] });
  expect(build({ kind: "constant", value: "🍊" }, { maxLength: 1 })).toMatchObject({ ok: true });
});

it("distinguishes unknown references, absent sample values, nullability and optional targets", () => {
  expect(build(field("unknown"))).toMatchObject({ ok: false, problems: [{ code: "unknown_source" }] });
  const absent = { ...sample, values: Object.create({ name: "inherited" }) };
  expect(build({ ...field("name"), transforms: [{ kind: "default", value: "fallback" }] }, {}, absent)).toMatchObject({ ok: false, problems: [{ code: "missing_source" }] });
  expect(build({ kind: "constant", value: null })).toMatchObject({ ok: false, problems: [{ code: "null" }] });
  expect(build({ kind: "constant", value: null }, { nullable: true })).toMatchObject({ ok: true, payload: { value: null } });
  expect(buildPayload(spec({}), sample, op([target("value", { required: false })]))).toMatchObject({ ok: true, payload: {} });
  expect(build(field("name"), {}, { ...sample, version: 2 })).toMatchObject({ ok: false, problems: [{ code: "source_version" }] });
  expect(build({ ...field("amount"), transforms: [{ kind: "moneyMajor", decimals: 2 }] }, { type: "numeric" })).toMatchObject({ ok: false, problems: [{ code: "type" }] });
});

it("uses structured templates and typed lookup keys; sensitive inputs mask the entire derived result", () => {
  const f = spec({
    label: { kind: "template", tokens: [{ ...field("name"), transforms: [{ kind: "trim" }] }, { kind: "literal", text: " / " }, field("login")] },
    code: { kind: "lookup", table: "users", key: field("login") },
  }, [{ name: "users", rows: [{ key: "private-alice", value: "sensitive-result" }] }]);
  const res = buildPayload(f, sample, op([target("label"), target("code")]));
  expect(res.ok).toBe(true);
  if (!res.ok) throw Error("expected a payload");
  expect(res.payload).toEqual({ label: "Alice / private-alice", code: "sensitive-result" });
  expect(res.trace[0]).toMatchObject({ refs: ["name", "login"], masked: true });
  expect(JSON.stringify([res.trace, previewPayload(res)])).not.toMatch(/private-alice|sensitive-result/);
  const lookup: ValueSource = { kind: "lookup", table: "table", key: { kind: "constant", value: 1 } };
  const rows = [{ key: "1", value: "wrong type" }];
  const attempt = (v: ValueSource) => buildPayload(spec({ value: v }, [{ name: "table", rows }]), sample, op([target("value")]));
  expect(attempt(lookup)).toMatchObject({ ok: false, problems: [{ code: "lookup_miss" }] });
  expect(attempt({ ...lookup, fallback: "other" })).toMatchObject({ ok: true, payload: { value: "other" } });
  expect(MappingSpec.safeParse(spec({}, [{ name: "table", rows: [...rows, ...rows] }])).success).toBe(false);
});

it("rejects ambiguous paths, unknown targets, unsafe paths and unsupported operations", () => {
  for (const p of ["__proto__.polluted", "constructor.x", "a.prototype", "a[0]", "a.0", "a.*", "a..b"]) expect(parseTarget(p).ok).toBe(false);
  const f = (name: string, type: OpField["type"] = "string"): OpField => ({ name, type, required: true });
  const project = (request: OpField[], method: "GET" | "POST" = "POST") => mappingTargets({ request, method, presets: {}, auto: {}, masked: [] });
  for (const fs of [[f("a.b")], [f("arr", "array")], [f("a"), f("a")]]) expect(project(fs).ok).toBe(false);
  expect(project([f("a")], "GET").ok).toBe(false);
  expect(buildPayload(spec({ bad: field("name") }), sample, op([]))).toMatchObject({ ok: false, problems: [{ path: "bad", code: "unknown_target" }] });
  expect(buildPayload(spec({}), sample, op([target("a"), target("a.b")])).ok).toBe(false);
});

it("sanitizes transport-owned markers, masks previews and never generates fixed/automatic values", () => {
  const meta = mappingTargets({
    method: "POST", request: ["fixed", "auto", "shown"].map(name => ({ name, type: "string", required: true })),
    presets: { fixed: "private-preset" }, auto: { auto: { kind: "external_id" } }, masked: ["shown"]
  });
  if (!meta.ok) throw Error("expected valid metadata");
  expect(JSON.stringify(meta)).not.toContain("private-preset");
  const result = buildPayload(spec({ shown: field("name") }), sample, meta.operationFields);
  if (!result.ok) throw Error("expected a payload");
  expect(result.payload).toEqual({ shown: " Alice " });
  expect(result.trace.map(t => t.mode)).toEqual(["fixed", "automatic", "mapped"]);
  expect(JSON.stringify(previewPayload(result))).not.toContain("Alice");
  expect(buildPayload(spec({ fixed: field("name") }), sample, meta.operationFields)).toMatchObject({ ok: false, problems: expect.arrayContaining([{ path: "fixed", code: "owned_target", message: expect.any(String) }]) });
});

it("enforces bounded specs and returns no more than 100 field problems", () => {
  const fields = Object.fromEntries(Array.from({ length: 301 }, (_, i) => ["f" + i, field("name")]));
  expect(MappingSpec.safeParse(spec(fields)).success).toBe(false);
  expect(MappingSpec.safeParse(spec({ v: { kind: "constant", value: "🍊".repeat(17000) } })).success).toBe(false);
  expect(MappingSpec.safeParse(spec({ v: { ...field("name"), transforms: Array(21).fill({ kind: "trim" }) } })).success).toBe(false);
  expect(MappingSpec.safeParse(spec({}, Array.from({ length: 21 }, (_, i) => ({ name: "t" + i, rows: [] })))).success).toBe(false);
  expect(MappingSpec.safeParse(spec({}, [{ name: "t", rows: Array.from({ length: 501 }, (_, i) => ({ key: i, value: i })) }])).success).toBe(false);
  const res = buildPayload(spec({}), sample, op(Object.keys(fields).map(p => target(p))));
  expect(res.ok ? [] : res.problems).toHaveLength(100);
});

it("preserves explicitly nullable OpenAPI leaves through connector validation into target metadata", async () => {
  const { fieldsFromOpenApi } = await import("./integrations");
  const { OperationSpec } = await import("./contracts/integrations");
  const schema = { type: "object", properties: { old: { type: "string", nullable: true }, modern: { type: ["integer", "null"] } } };
  const doc = { paths: { "/sample": { post: { requestBody: { content: { "application/json": { schema } } } } } } };
  const parsed = fieldsFromOpenApi(doc, "/sample", "POST");
  if (typeof parsed === "string") throw Error(parsed);
  const op = OperationSpec.parse({ ...parsed, key: "test", name: "Test", method: "POST", path: "/sample", timeoutMs: 10000, success: null, reference: null, presets: {}, auto: {}, masked: [] });
  expect(mappingTargets(op)).toMatchObject({ ok: true, operationFields: { targets: [{ path: "old", nullable: true }, { path: "modern", type: "numeric", nullable: true }] } });
});

it("validates exact-money declarations even for nullable sample values", () => {
  const empty = { ...sample, values: { ...sample.values, amount: null, name: null } };
  expect(build({ ...field("name"), transforms: [{ kind: "moneyMinor" }] }, { nullable: true }, empty)).toMatchObject({ ok: false });
  expect(build({ ...field("amount"), transforms: [{ kind: "moneyMinor" }] }, { nullable: true, type: "numeric" }, empty)).toMatchObject({ ok: false });
});

it("validates optional objects conditionally and preserves empty required object structure", () => {
  const fields = {
    objects: [{ path: "optional", required: false }, { path: "required", required: true }],
    targets: [target("optional.name"), target("optional.memo", { required: false })]
  };
  expect(buildPayload(spec({}), sample, fields)).toMatchObject({ ok: true, payload: { required: {} } });
  expect(buildPayload(spec({ "optional.memo": field("name") }), sample, fields)).toMatchObject({ ok: false, problems: [{ path: "optional.name", code: "required" }] });
  const raw = JSON.parse(JSON.stringify(spec({})));
  raw.fields = JSON.parse('{"__proto__":{"kind":"constant","value":"value"}}');
  expect(MappingSpec.safeParse(raw).success).toBe(false);
});

it("returns a diagnostic for ambiguous union types during OpenAPI import", async () => {
  const { fieldsFromOpenApi } = await import("./integrations");
  const schema = { type: "object", properties: { one: { type: ["array", "string", "null"] } } };
  const doc = { paths: { "/sample": { post: { requestBody: { content: { "application/json": { schema } } } } } } };
  expect(fieldsFromOpenApi(doc, "/sample", "POST")).toEqual(expect.stringMatching(/one.*type|type.*one/i));
});

it("keeps declared literal connector names that are Unicode, spaced or begin with a digit", () => {
  const names = ["2fa enabled", "顧客番号", "x-ref"];
  const meta = mappingTargets({ method: "POST", request: names.map(name => ({ name, type: "string", required: true })), auto: {}, presets: {}, masked: [] });
  if (!meta.ok) throw Error("expected declared literal names");
  expect(buildPayload(spec(Object.fromEntries(names.map(n => [n, { kind: "constant", value: "ok" }]))), sample, meta.operationFields))
    .toMatchObject({ ok: true, payload: { "2fa enabled": "ok", "顧客番号": "ok", "x-ref": "ok" } });
});

it("uses the connector's masking format on configured leaves and fully hides sensitive source values", () => {
  const mapped = build({ kind:"constant", value:"0123456789" }, { masked:true });
  if (!mapped.ok) throw Error("expected a payload");
  expect(mapped.trace[0]?.sample).toBe("01******89");
  expect(previewPayload(mapped)).toEqual({value:"01******89"});
  const secret = build(field("login"), { masked:true });
  if (!secret.ok) throw Error("expected a payload");
  expect(secret.trace[0]?.sample).toBe("••••");
});

it("bounds the persisted mapping size after date-transform time zones are filled", () => {
  const raw = { ...spec({}), fields: {
    stamp: { kind: "field", key: "name", transforms: [{kind:"date",pattern:"yyyy-MM-dd"}] },
    text: { kind: "constant", value: "" },
  } };
  raw.fields.text.value = "a".repeat(65_536 - JSON.stringify(raw).length);
  expect(JSON.stringify(raw).length).toBe(65_536);
  expect(MappingSpec.safeParse(raw).success).toBe(false);
});

it("projects fixed and user-mapped leaves on a published operation predating auto fields", () => {
  const legacy = {
    method: "POST" as const, masked: [], presets: { fixed: "private" },
    request: ["fixed", "name"].map(name => ({ name, type: "string" as const, required: true })),
  };
  expect(mappingTargets(legacy)).toMatchObject({ ok: true, operationFields: {
    targets: [{ path: "fixed", mode: "fixed" }, { path: "name", mode: "mapped" }],
  } });
});

it("blocks null-only OpenAPI leaves before a non-null string can reach a mapped payload", async () => {
  const { fieldsFromOpenApi } = await import("./integrations");
  function importAndBuild(type: string | string[]) {
    const schema = { type: "object", required: ["x"], properties: { x: { type } } };
    const doc = { paths: { "/sample": { post: { requestBody: { content: { "application/json": { schema } } } } } } };
    const imported = fieldsFromOpenApi(doc, "/sample", "POST");
    if (typeof imported === "string") return imported;
    const projected = mappingTargets({ method: "POST", request: imported.request, presets: {}, auto: {}, masked: [] });
    if (!projected.ok) return projected;
    return buildPayload(spec({ x: { kind: "constant", value: "invalid" } }), sample, projected.operationFields);
  }
  for (const type of ["null", ["null"]]) expect(importAndBuild(type)).toEqual(expect.stringMatching(/non-null type.*"x"/));
});
