import { expect } from "bun:test";
import { eq } from "drizzle-orm";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultReportSpec } from "@starterkit/shared/report-spec";
import type { ReportTemplateDetail } from "@starterkit/shared/contracts/reports";
import { call, resetData, signIn } from "../../../../../test/helpers/app";
import { db } from "../../../../kernel/db";
import { roles, rolePermissions } from "../../../rbac";
import { spaceMembers, spaces, spaceMembersDataset } from "../../../spaces";
import { users } from "../../../users";
import { registerReportDatasets, type DatasetProvider } from "../../registry";

export async function fileFixture(custom?: Partial<DatasetProvider>) {
  await resetData();
  const spaceId = Bun.randomUUIDv7(), roleId = Bun.randomUUIDv7();
  const root = await mkdtemp(join(tmpdir(), "starterkit-reports-"));
  const previous = process.env.REPORT_ROOT;
  process.env.REPORT_ROOT = root;
  const cleanup = async () => {
    if (previous === undefined) delete process.env.REPORT_ROOT; else process.env.REPORT_ROOT = previous;
    await rm(root, { recursive: true, force: true });
  };
  await db.insert(spaces).values({ id: spaceId, code: "files", name: "Files" });
  await db.insert(roles).values({ id: roleId, key: roleId, name: "Reporter" });
  await db.insert(rolePermissions).values(["report.view", "report.generate", "report.edit", "report.download", "report.download_full"]
    .map(permission => ({ roleId, permission })));
  for (const username of ["viewer", "admin"]) {
    const [u] = await db.select({ id: users.id }).from(users).where(eq(users.username, username));
    await db.insert(spaceMembers).values({ spaceId, role: roleId, userId: u!.id });
  }
  const token = await signIn("viewer"), admin = await signIn("admin");
  const provider = { ...spaceMembersDataset, ...custom, key: "fixture." + spaceId,
    authorize: async (...args: Parameters<DatasetProvider["authorize"]>) => args[1].spaceId === spaceId && (custom?.authorize ?? spaceMembersDataset.authorize)(...args) };
  registerReportDatasets([provider]);
  const spec = defaultReportSpec(provider), base = "/v1/spaces/" + spaceId + "/reports";
  const res = await call("POST", base + "/templates", { token, body: { name: "Roster", dataset: spec.dataset } });
  expect(res.status).toBe(201);
  const template = await res.json() as ReportTemplateDetail;
  const version = template.versions[0]!, versionRoute = base + "/templates/" + template.id + "/versions/" + version.id;
  const activate = async () => {
    const save = await call("PATCH", versionRoute, { token, body: { spec, revision: 1 } });
    expect(save.status).toBe(200);
    const { revision } = await save.json() as { revision: number };
    expect((await call("POST", versionRoute + "/activate", { token, body: { revision } })).status).toBe(200);
  };
  const input = { templateId: template.id, parameters: {}, masking: "masked", idempotencyKey: Bun.randomUUIDv7() };
  const request = (body: unknown = input) => call("POST", base + "/files", { token, body });
  return { cleanup, root, spaceId, token, admin, spec, base, template, versionRoute, roleId, activate, request, input };
}
