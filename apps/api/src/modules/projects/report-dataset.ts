import { and, desc, gt, lte } from "drizzle-orm";
import { REPORT_LIMITS } from "@starterkit/shared/reports";
import type { InTx } from "../../kernel/db";
import { ApiError } from "../../kernel/errors";
import { actorPermissions } from "../auth";
import type { DatasetProvider, DatasetScope } from "../reports";
import { canReadSpaceReports } from "../spaces";
import { projects } from "./schema";

async function authorize(tx: InTx, scope: DatasetScope) {
  return await canReadSpaceReports(tx, scope) && (await actorPermissions(tx, scope.userId)).has("project.view");
}

export const projectsDataset: DatasetProvider = {
  key: "projects.directory", version: 1, label: "Organization projects", sourceTable: projects,
  fields: [
    { key: "name", label: "Project name", type: "text", sensitive: false },
    { key: "status", label: "Status", type: "text", sensitive: false },
    { key: "createdAt", label: "Created at", type: "date", sensitive: false },
    { key: "updatedAt", label: "Last updated", type: "date", sensitive: false },
  ],
  authorize,
  async boundary(tx, scope) {
    if (!await authorize(tx, scope)) throw new ApiError("forbidden");
    const [last] = await tx.select({ id: projects.id }).from(projects).orderBy(desc(projects.id)).limit(1);
    return { kind: "live", cutoff: last?.id ?? "", capturedAt: new Date().toISOString() };
  },
  async read(tx, scope, boundary, cursor, limit) {
    if (!await authorize(tx, scope)) throw new ApiError("forbidden");
    if (!Number.isInteger(limit) || limit < 1 || limit > REPORT_LIMITS.page) throw new ApiError("bad_request", "Choose a page size from 1 to 500.");
    if (!boundary.cutoff) return { rows: [], next: null };
    const records = await tx.select({ id: projects.id, name: projects.name, status: projects.status,
      createdAt: projects.createdAt, updatedAt: projects.updatedAt }).from(projects)
      .where(and(lte(projects.id, boundary.cutoff), cursor ? gt(projects.id, cursor) : undefined))
      .orderBy(projects.id).limit(limit);
    return { rows: records.map(({ id, name, status, createdAt, updatedAt }) => ({
      id, values: { name, status, createdAt: createdAt.toISOString(), updatedAt: updatedAt.toISOString() },
    })), next: records.length === limit ? records.at(-1)!.id : null };
  },
  async authorizeArtifact(tx, scope, context) {
    return context.datasetVersion === 1 && context.policyVersion === 1 && authorize(tx, scope);
  },
};
