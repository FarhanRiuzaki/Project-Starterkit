import { and, eq, ilike, or, sql } from "drizzle-orm";
import type { CreateReportConfigurationBody, ReportConfigurationListQuery } from "@starterkit/shared/contracts/reports";
import type { InTx } from "../../kernel/db";
import { ApiError, notFound } from "../../kernel/errors";
import { likeEscape, one, pageQuery, sortSql } from "../../kernel/pagination";
import { specHash } from "../../kernel/versions";
import { recordActivity } from "../audit";
import { currentMutationActor, type Ctx } from "../auth";
import { spaces, withSpace } from "../spaces";
import { fileProvider, reportAccess, scopeOf } from "./file-access";
import { registeredDatasets } from "./registry";
import { openParameters, sealParameters, validateParameters } from "./report-parameters";
import { reportConfigurations as configs, reportTemplates as designs, reportVersions } from "./schema";
import { templateRow } from "./service";

const scoped = <T>(ctx: Ctx, fn: (tx: InTx) => Promise<T>) => withSpace({ spaceIds: [ctx.space!.id], userId: ctx.user.id }, fn);
const owned = (ctx: Ctx) => and(eq(configs.spaceId, ctx.space!.id), eq(configs.ownerId, ctx.user.id));
const fields = { id: configs.id, name: configs.name, templateId: configs.templateId, masking: configs.masking, createdAt: configs.createdAt };
const target = (c: { id: string; name: string }) => ({ type: "report_configuration", id: c.id, label: c.name });

async function writer(tx: InTx, ctx: Ctx, masking: "masked" | "full") {
  const actor = await currentMutationActor(tx, ctx, null, "request");
  const access = await reportAccess(tx, scopeOf(ctx));
  if (!access.can("report.view") || !access.can("report.generate") || masking === "full" && !access.can("report.download_full")) throw new ApiError("forbidden");
  const [space] = await tx.select({ status: spaces.status }).from(spaces).where(eq(spaces.id, ctx.space!.id)).for("share");
  if (!space || space.status === "archived") throw new ApiError("space_archived");
  return actor;
}

export function configurationPage(ctx: Ctx, q: ReportConfigurationListQuery) {
  return scoped(ctx, async tx => {
    await currentMutationActor(tx, ctx, null, "request");
    const scope = scopeOf(ctx), access = await reportAccess(tx, scope);
    if (!access.can("report.view")) throw new ApiError("forbidden");
    const allowed = [];
    for (const p of registeredDatasets()) {
      if (await p.authorize(tx, scope) && await p.authorizeArtifact(tx, scope, { policyVersion: 1, datasetVersion: p.version })) {
        allowed.push(and(eq(designs.datasetKey, p.key), eq(designs.datasetVersion, p.version)));
      }
    }
    const where = and(owned(ctx), or(...allowed) ?? sql`false`, access.can("report.download_full") ? undefined : eq(configs.masking, "masked"),
      q.q ? ilike(configs.name, "%" + likeEscape(q.q) + "%") : undefined);
    const join = and(eq(configs.spaceId, designs.spaceId), eq(configs.templateId, designs.id));
    return pageQuery({ rows: tx.select({ ...fields, templateName: designs.name, archivedDesign: designs.archived }).from(configs).innerJoin(designs, join).where(where).$dynamic(),
      count: tx.select(one).from(configs).innerJoin(designs, join).where(where).$dynamic(), query: q, on: tx,
      orderBy: sortSql(q.sort, { name: sql`lower(${configs.name})`, createdAt: configs.createdAt }, "name", configs.id),
      map: r => ({ ...r, createdAt: r.createdAt.toISOString() }) });
  });
}

export function createConfiguration(ctx: Ctx, input: CreateReportConfigurationBody) {
  return scoped(ctx, async tx => {
    const t = await templateRow(tx, ctx, input.templateId, true);
    const actor = await writer(tx, ctx, input.masking);
    await fileProvider(tx, scopeOf(ctx), { ...t, policyVersion: 1 });
    const { name, masking } = input;
    const id = input.id.toLowerCase(), templateId = t.id;
    const [prior] = await tx.select({ ...fields, parametersEnc: configs.parametersEnc }).from(configs).where(and(owned(ctx), eq(configs.id, id)));
    if (prior) {
      if (prior.name !== name || prior.templateId !== templateId || prior.masking !== masking ||
        specHash(openParameters("configuration", t.spaceId, id, prior.parametersEnc)) !== specHash(input.parameters)) throw new ApiError("duplicate");
      return { id, name, templateId, masking, templateName: t.name, archivedDesign: t.archived, createdAt: prior.createdAt.toISOString() };
    }
    if (t.archived) throw new ApiError("invalid_state", "Restore this design before adding a report.");
    const [active] = await tx.select({ spec: reportVersions.spec }).from(reportVersions).where(and(eq(reportVersions.templateId, t.id), eq(reportVersions.status, "active")));
    if (!active) throw new ApiError("invalid_state", "Activate a design version before adding a report.");
    validateParameters(active.spec, t.name, input.parameters);
    const [row] = await tx.insert(configs).values({ id, name, templateId, masking, spaceId: t.spaceId, ownerId: ctx.user.id,
      parametersEnc: sealParameters("configuration", t.spaceId, id, input.parameters) }).onConflictDoNothing().returning(fields);
    if (!row) throw new ApiError("duplicate");
    await recordActivity(tx, actor, { action: "report.configuration_create", target: target(row), after: { templateId, masking } });
    return { ...row, templateName: t.name, archivedDesign: t.archived, createdAt: row.createdAt.toISOString() };
  });
}

export async function ownedConfiguration(tx: InTx, ctx: Ctx, id: string) {
  const [c] = await tx.select().from(configs).where(and(owned(ctx), eq(configs.id, id))).for("share");
  if (!c) throw notFound("saved report");
  return c;
}

export function removeConfiguration(ctx: Ctx, id: string) {
  return scoped(ctx, async tx => {
    const [c] = await tx.select().from(configs).where(and(owned(ctx), eq(configs.id, id))).for("update");
    if (!c) throw notFound("saved report");
    const actor = await writer(tx, ctx, c.masking);
    const design = await templateRow(tx, ctx, c.templateId);
    await fileProvider(tx, scopeOf(ctx), { ...design, policyVersion: 1 });
    await tx.delete(configs).where(and(owned(ctx), eq(configs.id, id)));
    await recordActivity(tx, actor, { action: "report.configuration_delete", target: target(c), before: { templateId: c.templateId, masking: c.masking } });
    return { ok: true as const };
  });
}
