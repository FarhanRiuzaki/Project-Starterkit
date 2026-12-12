import { beforeEach, expect, it } from "bun:test";
import { and, eq } from "drizzle-orm";
import { REPORT_LIMITS } from "@starterkit/shared/reports";
import type { DataField } from "@starterkit/shared/data-fields";
import { defaultReportSpec } from "@starterkit/shared/report-spec";
import type { ReportDatasetDto, ReportTemplateDetail, ReportVersionDto } from "@starterkit/shared/contracts/reports";
import { call, platformAdmin, resetData, signIn } from "../../../../../test/helpers/app";
import { asAppRole } from "../../../../../test/helpers/app-role";
import { datasetFor, registerReportDatasets } from "../../registry";
import { reportFiles, reportTemplates, reportVersions, reportWorkRows } from "../../schema";
import { db } from "../../../../kernel/db";
import { activity } from "../../../audit";
import { projects } from "../../../projects";
import { roles, rolePermissions } from "../../../rbac";
import { spaceMembers, spaces, spaceMembersDataset, withSpace } from "../../../spaces";
import { users } from "../../../users";

const a = Bun.randomUUIDv7(), b = Bun.randomUUIDv7(), role = Bun.randomUUIDv7();
const path = (space = a) => `/v1/spaces/${space}/reports`;
const dataset = { key: "spaces.members", version: 1 };
let token: string, viewer: string;
beforeEach(async () => {
  await resetData();
  await db.insert(spaces).values([{ id: a, code: "a", name: "First" }, { id: b, code: "b", name: "Second" }]);
  viewer = (await db.select().from(users).where(eq(users.username, "viewer")))[0]!.id;
  await db.insert(roles).values({ id: role, key: role, name: "Reporting editor" });
  await db.insert(rolePermissions).values(["report.view", "report.edit"].map(permission => ({ roleId: role, permission })));
  await db.insert(spaceMembers).values({ spaceId: a, userId: viewer, role });
  token = await signIn("viewer");
});
const send = (method: string, suffix: string, body?: unknown) => call(method, path() + suffix, { token, body });
async function create() {
  const r = await send("POST", "/templates", { name: "Roster", dataset });
  expect(r.status).toBe(201);
  return await r.json() as ReportTemplateDetail;
}

it("lists authorized datasets, enforces space access and prevents cross-space ID reads", async () => {
  expect(await (await send("GET", "/datasets")).json()).toMatchObject({ items: [{ ...dataset, module: "spaces", sourceTable: "space_members", references: expect.arrayContaining([
    { table: "users", columns: ["user_id"], referencedColumns: ["id"] },
    { table: "roles", columns: ["role"], referencedColumns: ["key"] },
    { table: "spaces", columns: ["space_id"], referencedColumns: ["id"] },
  ]) }], total: 1 });
  expect((await call("GET", path(b) + "/datasets", { token })).status).toBe(403);
  expect((await call("GET", path() + "/templates", { token: await platformAdmin() })).status).toBe(403);
  expect((await call("GET", path() + "/datasets?sort=bogus")).status).toBe(400);
  const t = await create();
  await db.insert(spaceMembers).values({ spaceId: b, userId: viewer, role });
  expect((await call("GET", path(b) + "/templates/" + t.id, { token })).status).toBe(404);
});

it("discovers the projects module when its permission is granted and rechecks access on rows and artifacts", async () => {
  const list = async () => {
    const response = await send("GET", "/datasets?q=projects.directory");
    expect(response.status).toBe(200);
    return (await response.json() as { items: ReportDatasetDto[] }).items;
  };
  expect(await list()).toEqual([]);
  const [viewerRole] = await db.select().from(roles).where(eq(roles.name, "Viewer"));
  const grant = { roleId: viewerRole!.id, permission: "project.view" };
  await db.insert(rolePermissions).values(grant);
  expect(await list()).toMatchObject([{ module: "projects", sourceTable: "projects", references: [] }]);
  const provider = datasetFor("projects.directory", 1)!;
  const scope = { spaceId: a, userId: viewer };
  const scoped = <T>(fn: Parameters<typeof withSpace<T>>[1]) => withSpace({ spaceIds: [a], userId: viewer }, fn);
  const id = Bun.randomUUIDv7();
  await db.insert(projects).values({ id, name: "Project catalog fixture" });
  const boundary = await scoped(tx => provider.boundary(tx, scope));
  const page = () => scoped(tx => provider.read(tx, scope, boundary, null, REPORT_LIMITS.page));
  expect((await page()).rows).toContainEqual({ id, values: { name: "Project catalog fixture", status: "active",
    createdAt: expect.any(String), updatedAt: expect.any(String) } });
  const artifact = () => scoped(tx => provider.authorizeArtifact(tx, scope, { policyVersion: 1, datasetVersion: 1 }));
  expect(await artifact()).toBe(true);
  await db.delete(rolePermissions).where(and(eq(rolePermissions.roleId, grant.roleId), eq(rolePermissions.permission, grant.permission)));
  expect(await list()).toEqual([]);
  expect(await page().catch(e => e.code)).toBe("forbidden");
  expect(await artifact()).toBe(false);
});

it("opens and edits a wide provider's draft using any field in the full catalog", async () => {
  const userId = viewer;
  const dataset = { key: `test.wide.${userId}`, version: 1 };
  const fields: DataField[] = Array.from({ length: REPORT_LIMITS.columns + 1 }, (_, i) => ({
    key: `f${i}`, label: `Field ${i}`, type: "text", sensitive: false,
  }));
  registerReportDatasets([{ ...spaceMembersDataset, ...dataset, fields,
    authorize: async (tx, scope) => scope.userId === userId && spaceMembersDataset.authorize(tx, scope),
  }]);
  const catalog = await send("GET", "/datasets?q=" + dataset.key);
  expect(catalog.status).toBe(200);
  const { items } = await catalog.json() as { items: ReportDatasetDto[] };
  expect(items.map(item => item.fields)).toEqual([fields]);

  const created = await send("POST", "/templates", { name: "Wide report", dataset });
  expect(created.status).toBe(201);
  const template = await created.json() as ReportTemplateDetail;
  const route = `/templates/${template.id}/versions/${template.versions[0]!.id}`;
  const opened = await send("GET", route);
  expect(opened.status).toBe(200);
  const { revision, spec } = await opened.json() as ReportVersionDto;
  expect(spec.columns).toHaveLength(REPORT_LIMITS.columns);
  const extra = items[0]!.fields[REPORT_LIMITS.columns]!;
  expect(spec.columns.map(column => column.id)).not.toContain(extra.key);
  spec.columns[0] = { ...spec.columns[0]!, id: extra.key, header: extra.label, content: { kind: "field", ref: extra.key, fallback: "" } };
  const saved = await send("PATCH", route, { revision, spec });
  expect(saved.status).toBe(200);
  expect(await saved.json()).toMatchObject({ revision: revision + 1 });
  const active = await send("POST", route + "/activate", { revision: revision + 1 });
  expect(active.status).toBe(200);
  expect(await active.json()).toMatchObject({ status: "active", spec });
});

it("reads real roster pages within the captured cutoff and rechecks policy and membership", async () => {
  const scope = { spaceId: a, userId: viewer };
  const scoped = <T>(fn: Parameters<typeof withSpace<T>>[1]) => withSpace({ spaceIds: [a], userId: viewer }, fn);
  const boundary = await scoped(tx => spaceMembersDataset.boundary(tx, scope));
  expect(boundary).toMatchObject({ kind: "live", cutoff: viewer });
  const later = Bun.randomUUIDv7();
  await db.insert(users).values({ id: later, username: "late-member", email: "late@example.test", name: "Late" });
  await db.insert(spaceMembers).values({ spaceId: a, userId: later, role: "viewer" });
  const first = await scoped(tx => spaceMembersDataset.read(tx, scope, boundary, null, 1));
  expect(first).toEqual({ next: viewer, rows: [{ id: viewer, values: { name: "Viewer User", username: "viewer", roleNames: "Reporting editor", active: true } }] });
  expect(await scoped(tx => spaceMembersDataset.read(tx, scope, boundary, first.next, 1))).toEqual({ next: null, rows: [] });
  const artifact = (policyVersion: number) => scoped(tx => spaceMembersDataset.authorizeArtifact(tx, scope, { policyVersion, datasetVersion: 1 }));
  expect(await artifact(1)).toBe(true);
  expect(await artifact(2)).toBe(false);
  await db.delete(spaceMembers).where(eq(spaceMembers.userId, viewer));
  expect(await artifact(1)).toBe(false);
  expect(await scoped(tx => spaceMembersDataset.read(tx, scope, boundary, null, 1)).catch(e => e.code)).toBe("forbidden");
});

it("isolates templates, versions, files and staged rows as the non-bypass application role", async () => {
  const t = await create(), draft = t.versions[0]!;
  const fileId = Bun.randomUUIDv7(), attempt = Bun.randomUUIDv7();
  const spec = defaultReportSpec(spaceMembersDataset);
  await db.transaction(async tx => {
    await asAppRole(tx);
    await withSpace({ spaceIds: [a], userId: viewer }, async scoped => {
      await scoped.insert(reportFiles).values({ id: fileId, spaceId: a, requesterId: viewer, versionId: draft.id,
        versionSnapshot: { id: draft.id, templateId: t.id, version: draft.version, revision: draft.revision, spec, specHash: draft.specHash },
        datasetKey: dataset.key, datasetVersion: 1, policyVersion: 1, policyContext: {}, masking: "masked", parameters: {},
        idempotencyKey: fileId, expiresAt: new Date(Date.now() + 3600_000) });
      await scoped.insert(reportWorkRows).values({ spaceId: a, fileId, attempt, ordinal: 1, sourceId: viewer, values: ["row"], groupKey: [] });
    }, tx);
    for (const [ids, expected] of [[[a], 1], [[b], 0], [[], 0]] as const) {
      await withSpace({ spaceIds: [...ids], userId: viewer }, async scoped => {
        for (const table of [reportTemplates, reportVersions, reportFiles, reportWorkRows]) expect(await scoped.$count(table)).toBe(expected);
      }, tx);
    }
    const cross = await withSpace({ spaceIds: [b], userId: viewer }, scoped => scoped.insert(reportWorkRows)
      .values({ spaceId: b, fileId, attempt, ordinal: 2, sourceId: viewer, values: [], groupKey: [] }).execute(), tx).catch(e => e.cause?.errno);
    expect(cross).toBe("23503");
  });
});

it("validates rule paths on activation and records complete redacted snapshots when a draft is discarded", async () => {
  const t = await create(), v = t.versions[0]!, route = `/templates/${t.id}/versions/${v.id}`;
  expect((await send("PATCH", "/templates/invalid/versions/invalid", {})).status).toBe(400);
  expect((await send("GET", "/templates/invalid")).status).toBe(404);
  expect((await send("GET", `/templates/${t.id}/versions/${Bun.randomUUIDv7()}`)).status).toBe(404);
  const spec = defaultReportSpec(spaceMembersDataset);
  spec.columns[0]!.content = { kind: "formula", expression: "" };
  spec.filters.push({ field: "name", op: "is", values: ["private fixture literal"] });
  spec.sections.footer = "private fixture footer";
  expect((await send("PATCH", route, { revision: 1, spec, name: "" })).status).toBe(200);
  expect(await (await send("POST", route + "/activate", { revision: 2 })).json()).toMatchObject({ error: { message: expect.stringContaining("name") } });
  expect((await send("PATCH", route, { revision: 2, spec, name: "Restored" })).status).toBe(200);
  expect(await (await send("POST", route + "/activate", { revision: 3 })).json()).toMatchObject({ error: { message: expect.stringContaining("columns.0.content.expression") } });
  expect((await send("DELETE", route, { revision: 2 })).status).toBe(409);
  expect((await send("DELETE", route, { revision: 3 })).status).toBe(200);
  const [entry] = await db.select().from(activity).where(eq(activity.action, "report.discard"));
  expect(entry!.after).toBeNull();
  expect(entry!.before).toMatchObject({ id: v.id, templateId: t.id, revision: 3, spec: { dataset, groups: [], totals: spec.totals,
    filters: [{ field: "name", op: "is", values: [expect.any(String)] }], columns: expect.any(Array), output: { masking: "masked" } } });
  expect(JSON.stringify(entry)).not.toContain("private fixture");
  expect((await send("GET", route)).status).toBe(404);
});

it("saves incomplete drafts, enforces revision CAS, activates directly and preserves retired versions", async () => {
  const t = await create(), draft = t.versions[0]!;
  const prefix = `/templates/${t.id}`, route = prefix + "/versions/" + draft.id;
  const spec = defaultReportSpec(spaceMembersDataset);
  let revision = draft.revision;
  for (const edit of [
    { ...spec, dataset: { ...dataset, key: "unknown" } },
    { ...spec, dataset: { ...dataset, version: 20 } },
    { ...spec, columns: spec.columns.map(c => ({ ...c, content: { kind: "field", ref: "missing", fallback: "" } })) },
  ]) {
    expect((await send("PATCH", route, { spec: edit, revision })).status).toBe(200);
    revision++;
    expect((await send("POST", route + "/activate", { revision })).status).toBe(400);
  }
  const saves = await Promise.all(["Roster A", "Roster B"].map(name => send("PATCH", route, { revision, spec, name })));
  expect(saves.map(r => r.status).sort()).toEqual([200, 409]);
  expect(await saves.find(r => r.status === 409)!.json()).toMatchObject({ error: { code: "invalid_state" } });
  revision++;
  const auditCount = await db.$count(activity);
  expect(await (await send("PATCH", route, { revision, spec })).json()).toMatchObject({ revision });
  expect(await db.$count(activity)).toBe(auditCount);
  expect((await send("POST", route + "/activate", { revision })).status).toBe(200);
  expect((await send("PATCH", route, { revision, spec })).status).toBe(409);
  expect((await send("DELETE", route, { revision })).status).toBe(409);
  const next = await (await send("POST", prefix + "/draft")).json() as ReportVersionDto;
  expect(next.version).toBe(2);
  expect((await send("POST", prefix + "/versions/" + next.id + "/activate", { revision: next.revision })).status).toBe(200);
  expect(await (await send("GET", route)).json()).toMatchObject({ status: "retired", spec });
  const last = await (await send("POST", prefix + "/draft")).json() as ReportVersionDto;
  expect((await send("DELETE", prefix + "/versions/" + last.id, { revision: last.revision })).status).toBe(200);
  expect((await send("PATCH", prefix, { archived: true })).status).toBe(200);
  expect((await send("POST", prefix + "/draft")).status).toBe(409);
});
