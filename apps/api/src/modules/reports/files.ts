import { and, eq, ilike, or, sql } from "drizzle-orm";
import type { GenerateReportBody, ReportFileDto, ReportFileListQuery } from "@starterkit/shared/contracts/reports";
import { appDate } from "@starterkit/ui/lib/format";
import type { InTx } from "../../kernel/db";
import { ApiError } from "../../kernel/errors";
import { enqueue, QUEUES } from "../../kernel/jobs";
import { likeEscape, one, pageQuery, sortSql } from "../../kernel/pagination";
import { specHash } from "../../kernel/versions";
import { recordActivity } from "../audit";
import { currentMutationActor, type Ctx } from "../auth";
import { spaces, withSpace } from "../spaces";
import { ownedConfiguration } from "./configurations";
import { openParameters, sealParameters, validateParameters } from "./report-parameters";
import { compileReport, fillReportTokens } from "./cells";
import { authorizeReportFile, fileForActor, fileProvider, reportAccess, scopeOf, type FileRow } from "./file-access";
import { ReportProblem } from "./fields";
import { reportActionAvailable } from "./readiness";
import { registeredDatasets } from "./registry";
import { activationProblem } from "./rules";
import { reportFiles as files, reportVersions as versions } from "./schema";
import { templateRow, versionRow } from "./service";
import { openArtifact, safeFilename, MIME } from "./storage";

type Input = GenerateReportBody & { versionId?: string; revision?: number; configuration?: { id: string; name: string } };
const scoped = <T>(ctx: Ctx, fn: (tx: InTx) => Promise<T>) => withSpace({ spaceIds: [ctx.space!.id], userId: ctx.user.id }, fn);
const nameOf = (f: FileRow) => String(f.policyContext.name ?? "Report");
const fileDto = (f: FileRow): ReportFileDto => ({ id: f.id, templateId: f.versionSnapshot.templateId, versionId: f.versionSnapshot.id,
  version: f.versionSnapshot.version, revision: f.versionSnapshot.revision, name: nameOf(f), filename: String(f.policyContext.filename ?? "Report"),
  dataset: { key: f.datasetKey, version: f.datasetVersion }, masking: f.masking, format: f.versionSnapshot.spec.output.format, sample: f.sample,
  state: f.expiresAt.getTime() <= Date.now() ? "expired" : f.state, readConsistency: "Data read during generation",
  capturedAt: f.boundary?.capturedAt ?? null, createdAt: f.createdAt.toISOString(), expiresAt: f.expiresAt.toISOString(),
  scanned: f.scanned, detailRows: f.detailRows, bytes: f.bytes, checksum: f.checksum, error: f.error });

async function enqueueReport(tx: InTx, ctx: Ctx, input: Input, available: boolean): Promise<ReportFileDto> {
  const scope = scopeOf(ctx), sample = !!input.versionId;
  const actor = await currentMutationActor(tx, ctx, null, "request"), access = await reportAccess(tx, scope);
  if (!access.can("report.view") || !access.can(sample ? "report.edit" : "report.generate") || (input.masking === "full" && !access.can("report.download_full"))) throw new ApiError("forbidden");
  const fingerprint = specHash(input.configuration ? { configurationId: input.configuration.id } : input);
  const existing = async () => {
    const [found] = await tx.select().from(files).where(and(eq(files.spaceId, scope.spaceId), eq(files.requesterId, scope.userId), eq(files.idempotencyKey, input.idempotencyKey)));
    if (found) {
      if (found.policyContext.requestHash !== fingerprint) throw new ApiError("duplicate", "Use a new idempotency key for different report settings.");
      await fileProvider(tx, scope, found);
      return fileDto(found);
    }
  };
  const t = await templateRow(tx, ctx, input.templateId, true);
  const prior = await existing();
  if (prior) return prior;
  const [space] = await tx.select({ status: spaces.status }).from(spaces).where(eq(spaces.id, scope.spaceId)).for("share");
  if (!space || space.status === "archived") throw new ApiError("space_archived");
  if (t.archived) throw new ApiError("invalid_state", "Restore this template before requesting a new report.");
  const v = input.versionId ? await versionRow(tx, t, input.versionId) :
    (await tx.select().from(versions).where(and(eq(versions.templateId, t.id), eq(versions.status, "active"))))[0];
  if (!v || (sample && (v.status !== "draft" || v.revision !== input.revision))) throw new ApiError("invalid_state",
    sample ? "Reload the latest draft revision before creating a sample." : "Activate a report version before generating a file.");
  const { key: datasetKey, version: datasetVersion } = v.spec.dataset;
  const provider = await fileProvider(tx, scope, { datasetKey, datasetVersion, policyVersion: 1 });
  const spec = { ...v.spec, output: { ...v.spec.output, masking: input.masking } };
  const invalid = activationProblem(t.name, spec, provider.fields);
  if (invalid) throw new ApiError("bad_request", invalid);
  const compiled = compileReport(spec, provider.fields);
  if (!compiled.ok) throw new ApiError("bad_request", compiled.problems[0]!.path + ": " + compiled.problems[0]!.message);
  if (input.configuration) validateParameters(spec, t.name, input.parameters);
  const boundary = await provider.boundary(tx, scope);
  let filename: string;
  try { filename = safeFilename(fillReportTokens(spec.output.filename, { name: t.name, parameters: input.parameters, date: appDate(Date.parse(boundary.capturedAt)) }, "output.filename"), spec.output.format); }
  catch (e) { if (e instanceof ReportProblem) throw new ApiError("bad_request", e.message); throw e; }
  if (!available) throw new ApiError("unavailable");
  const id = Bun.randomUUIDv7();
  const [f] = await tx.insert(files).values({ id, spaceId: scope.spaceId, requesterId: scope.userId, versionId: v.id,
    versionSnapshot: { id: v.id, templateId: t.id, version: v.version, revision: v.revision, spec: v.spec, specHash: v.specHash },
    datasetKey, datasetVersion, policyVersion: 1, policyContext: { requestHash: fingerprint, name: input.configuration?.name ?? t.name, designName: t.name, filename }, boundary, masking: input.masking,
    parameters: {}, parametersEnc: sealParameters("file", scope.spaceId, id, input.parameters), idempotencyKey: input.idempotencyKey, sample, expiresAt: new Date(Date.now() + (sample ? 1 : 7) * 86400000) })
    .onConflictDoNothing().returning();
  if (!f) { const winner = await existing(); if (winner) return winner; throw new ApiError("duplicate"); }
  await enqueue(QUEUES.reportMake, { spaceId: scope.spaceId, fileId: f.id }, { key: f.id, tx });
  await recordActivity(tx, actor, { action: "report.generate", target: { type: "report_file", id: f.id, label: "Report file" },
    after: { versionId: v.id, masking: f.masking, sample } });
  return fileDto(f);
}
export async function createReportFile(ctx: Ctx, input: Input) {
  const available = await reportActionAvailable("generate");
  return scoped(ctx, tx => enqueueReport(tx, ctx, input, available));
}
export async function generateConfiguration(ctx: Ctx, id: string, idempotencyKey: string) {
  const available = await reportActionAvailable("generate");
  return scoped(ctx, async tx => {
    const c = await ownedConfiguration(tx, ctx, id);
    const scope = scopeOf(ctx), access = await reportAccess(tx, scope);
    if (!access.can("report.view") || !access.can("report.generate") || c.masking === "full" && !access.can("report.download_full")) throw new ApiError("forbidden");
    const design = await templateRow(tx, ctx, c.templateId, true);
    await fileProvider(tx, scope, { ...design, policyVersion: 1 });
    const parameters = openParameters("configuration", c.spaceId, c.id, c.parametersEnc);
    return enqueueReport(tx, ctx, { templateId: c.templateId, masking: c.masking, configuration: { id: c.id, name: c.name }, parameters, idempotencyKey }, available);
  });
}
export function reportFileDetail(ctx: Ctx, id: string) { return scoped(ctx, async tx => fileDto(await fileForActor(tx, ctx, id, "report.view"))); }
export async function visibleFileRows(tx: InTx, scope: ReturnType<typeof scopeOf>, access: Awaited<ReturnType<typeof reportAccess>>) {
  const allowed = [];
    for (const p of registeredDatasets()) {
      if (await p.authorize(tx, scope) && await p.authorizeArtifact(tx, scope, { policyVersion: 1, datasetVersion: p.version }))
        allowed.push(and(eq(files.datasetKey, p.key), eq(files.datasetVersion, p.version)));
    }
  return and(eq(files.spaceId, scope.spaceId), eq(files.policyVersion, 1), or(...allowed) ?? sql`false`,
      access.superadmin ? undefined : eq(files.requesterId, scope.userId), access.can("report.download_full") ? undefined : eq(files.masking, "masked"));
}
export function reportFilePage(ctx: Ctx, q: ReportFileListQuery) {
  return scoped(ctx, async tx => {
    await currentMutationActor(tx, ctx, null, "request");
    const scope = scopeOf(ctx), access = await reportAccess(tx, scope);
    if (!access.can("report.view")) throw new ApiError("forbidden");
    const state = sql`case when ${files.expiresAt} <= now() then 'expired' else ${files.state} end`;
    const where = and(await visibleFileRows(tx, scope, access),
      q.state ? eq(state, q.state) : undefined, q.q ? ilike(sql`(${files.policyContext} #>> '{}')::jsonb->>'name'`, "%" + likeEscape(q.q) + "%") : undefined);
    return pageQuery({ rows: tx.select().from(files).where(where).$dynamic(), count: tx.select(one).from(files).where(where).$dynamic(),
      orderBy: sortSql(q.sort, { createdAt: files.createdAt, state }, "-createdAt", files.id), query: q, map: fileDto, on: tx });
  });
}
export async function downloadReport(ctx: Ctx, id: string) {
  const f = await scoped(ctx, tx => authorizeReportFile(tx, ctx, id));
  const artifact = await openArtifact(f);
  try {
    await scoped(ctx, async tx => {
      const current = await authorizeReportFile(tx, ctx, id);
      if (current.attempt !== f.attempt) throw new ApiError("invalid_state");
      await recordActivity(tx, ctx, { action: "report.download", target: { type: "report_file", id, label: "Report file" },
        after: { bytes: f.bytes, checksum: f.checksum } });
    });
    return new Response(artifact.stream(), { headers: { "Content-Type": MIME[f.versionSnapshot.spec.output.format],
      "Content-Disposition": 'attachment; filename="' + safeFilename(String(f.policyContext.filename), f.versionSnapshot.spec.output.format) + '"',
      "Cache-Control": "private, no-store" } });
  } catch (e) { await artifact.close(); throw e; }
}
