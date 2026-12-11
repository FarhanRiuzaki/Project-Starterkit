import { beforeEach, expect, it } from "bun:test";
import { and, eq } from "drizzle-orm";
import { MASK } from "@starterkit/shared/audit";
import { defaultReportSpec } from "@starterkit/shared/report-spec";
import type { ReportPreviewDto, ReportTemplateDetail } from "@starterkit/shared/contracts/reports";
import { call, resetData, signIn } from "../../../../../test/helpers/app";
import { db } from "../../../../kernel/db";
import { roles, rolePermissions } from "../../../rbac";
import { spaceMembers, spaces, spaceMembersDataset } from "../../../spaces";
import { users } from "../../../users";
import { datasetFor, registerReportDatasets } from "../../registry";

let route: string, token: string, roleId: string, readLimits: number[], authorized: boolean;
let spec = defaultReportSpec(spaceMembersDataset);
beforeEach(async () => {
  await resetData();
  const spaceId = Bun.randomUUIDv7();
  roleId = Bun.randomUUIDv7();
  await db.insert(spaces).values({ id: spaceId, code: "preview", name: "Preview" });
  const [user] = await db.select().from(users).where(eq(users.username, "viewer"));
  await db.insert(roles).values({ id: roleId, key: roleId, name: "Preview editor" });
  await db.insert(rolePermissions).values(["report.view", "report.edit"].map(permission => ({ roleId, permission })));
  await db.insert(spaceMembers).values({ spaceId, role: roleId, userId: user!.id });
  token = await signIn("viewer");
  readLimits = [];
  authorized = true;
  const provider = { ...spaceMembersDataset, key: "test.preview." + spaceId,
    authorize: async (...args: Parameters<typeof spaceMembersDataset.authorize>) =>
      args[1].spaceId === spaceId && authorized && spaceMembersDataset.authorize(...args),
    read: async (...args: Parameters<typeof spaceMembersDataset.read>) => {
      const limit = args[4];
      readLimits.push(limit);
      return { rows: Array.from({ length: limit }, (_, i) => ({ id: String(i),
        values: { name: i < 190 ? "skip" : "selected", active: true, roleNames: "Roles", username: "private-name" } })), next: "more" };
    } };
  registerReportDatasets([provider]);
  spec = defaultReportSpec(provider);
  const base = `/v1/spaces/${spaceId}/reports/templates`;
  const response = await call("POST", base, { token, body: { name: "Preview", dataset: spec.dataset } });
  expect(response.status).toBe(201);
  const template = await response.json() as ReportTemplateDetail;
  route = base + "/" + template.id + "/versions/" + template.versions[0]!.id;
});
const preview = (body: unknown) => call("POST", route + "/preview", { token, body });

it("scans one page, renders at most five matches and labels totals for just the displayed sample", async () => {
  spec.filters = [{ field: "name", op: "is", values: ["selected"] }];
  spec.columns[0]!.total = "count";
  spec.columns[1]!.content = { kind: "formula", expression: "size(row.username)" };
  spec.totals.grandTotal = true;
  const response = await preview({ spec, revision: 1, parameters: {} });
  expect(response.status).toBe(200);
  const dto = await response.json() as ReportPreviewDto;
  expect(readLimits).toEqual([200]);
  expect(dto).toMatchObject({ scanned: 200, sample: true, masking: "masked", problems: [] });
  expect(dto.rows).toHaveLength(5);
  expect(dto.rows[0]?.cells[1]).toBe(MASK);
  expect(dto.lines.find(l => l.kind === "total")).toMatchObject({ label: "Sample total", values: [5, null, null, null] });
  expect(JSON.stringify(dto)).not.toContain("private-name");
});
it("checks revision, published or unsaved permissions, provider policy and current full-data rights", async () => {
  expect((await preview({ revision: 2, parameters: {} })).status).toBe(409);
  spec.output.masking = "full";
  expect((await preview({ spec, parameters: {} })).status).toBe(403);
  await db.insert(rolePermissions).values({ roleId, permission: "report.download_full" });
  const response = await preview({ spec, parameters: {} });
  expect(response.status).toBe(200);
  expect(JSON.stringify(await response.json())).toContain("private-name");
  await db.delete(rolePermissions).where(and(eq(rolePermissions.roleId, roleId), eq(rolePermissions.permission, "report.edit")));
  expect((await preview({ spec, parameters: {} })).status).toBe(403);
  expect((await preview({ parameters: {} })).status).toBe(200);
  authorized = false;
  expect((await preview({ parameters: {} })).status).toBe(403);
  expect(readLimits).toEqual([200, 200]);
});
it("rejects an unsafe stored expression at activation and reports its exact path before preview reads", async () => {
  spec.columns[0]!.content = { kind: "formula", expression: 'row["username"]' };
  expect((await call("PATCH", route, { token, body: { spec, revision: 1 } })).status).toBe(200);
  const activation = await call("POST", route + "/activate", { token, body: { revision: 2 } });
  expect(activation.status).toBe(400);
  expect(await activation.json()).toMatchObject({ error: { message: expect.stringContaining("columns.0.content.expression") } });
  const response = await preview({ parameters: {} });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ problems: [{ path: "columns.0.content.expression" }], rows: [], lines: [], scanned: 0 });
  expect(readLimits).toEqual([]);
});

it("blocks activation of Boolean date columns and allows text containing ISO dates and decimal numbers", async () => {
  const base = spec.columns[0]!;
  spec.columns = [{ ...base, content: { kind: "field", ref: "active", fallback: "" }, format: { kind: "date", pattern: "yyyy-MM-dd" } }];
  expect((await call("PATCH", route, { token, body: { spec, revision: 1 } })).status).toBe(200);
  const activation = await call("POST", route + "/activate", { token, body: { revision: 2 } });
  expect(activation.status).toBe(400);
  expect(await activation.json()).toMatchObject({ error: { message: expect.stringContaining("columns.0.format") } });
  const invalid = await preview({ revision: 2 });
  expect(await invalid.json()).toMatchObject({ problems: [{ path: "columns.0.format" }], scanned: 0 });
  expect(readLimits).toEqual([]);

  spec.columns[0]!.content = { kind: "text", value: "2026-12-11T17:00:00Z" };
  spec.columns.push({ ...base, id: "number", content: { kind: "text", value: "1234.5" },
    format: { kind: "number", decimals: 1, thousands: ",", negative: "minus", prefix: "", suffix: "" } });
  expect((await call("PATCH", route, { token, body: { spec, revision: 2 } })).status).toBe(200);
  expect((await call("POST", route + "/activate", { token, body: { revision: 3 } })).status).toBe(200);
  const dto = await (await preview({})).json() as ReportPreviewDto;
  expect(dto.problems).toEqual([]);
  expect(dto.lines.find(l => l.kind === "detail")?.cells).toEqual(["2026-12-12", "1,234.5"]);
});

it("returns one sample subtotal for equal date instants and keeps a distinct date separate", async () => {
  const base = datasetFor(spec.dataset.key, spec.dataset.version)!;
  const fields = [{ key: "when", label: "Day", type: "date", sensitive: false }] as const;
  const distinct = "2026-12-13T00:00:00+07:00";
  const dates = ["2026-12-11T17:00:00Z", distinct, "2026-12-12T00:00:00+07:00"];
  const provider = { ...base, key: base.key + ".dates", fields,
    read: async () => ({ rows: dates.map((when, i) => ({ id: String(i), values: { when } })), next: null }) };
  registerReportDatasets([provider]);
  const design = defaultReportSpec(provider);
  design.groups = ["when"];
  design.filters = [{ field: "when", op: "any_of", values: ["2026-12-12", distinct] }];
  design.columns[0]!.total = "count";
  design.totals.subtotals = true;
  const dto = await (await preview({ spec: design })).json() as ReportPreviewDto;
  expect(dto.problems).toEqual([]);
  expect(dto.rows).toHaveLength(3);
  expect(dto.lines.filter(l => l.kind === "group").map(l => l.cells)).toEqual([["12 Dec 2026"], ["13 Dec 2026"]]);
  expect(dto.lines.filter(l => l.kind === "subtotal").map(l => l.values)).toEqual([[2], [1]]);
  design.columns[0]!.content = { kind: "rownum" };
  design.columns[0]!.format = { kind: "text", case: "as_is" };
  const groupedOnly = await (await preview({ spec: design })).json() as ReportPreviewDto;
  expect(groupedOnly.problems).toEqual([]);
  expect(groupedOnly.lines.filter(l => l.kind === "group").map(l => l.cells)).toEqual([["2026-12-12"], ["2026-12-13"]]);
  expect(groupedOnly.lines.filter(l => l.kind === "subtotal").map(l => l.values)).toEqual([[2], [1]]);
});
