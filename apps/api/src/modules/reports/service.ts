import { and, desc, eq, ilike, sql } from "drizzle-orm";
import type { CreateReportTemplateBody, ReportDatasetListQuery, ReportTemplateListQuery, ReportVersionDto, SaveReportVersionBody } from "@starterkit/shared/contracts/reports";
import { ReportSpecSchema } from "@starterkit/shared/contracts/reports";
import { isSuperadmin } from "@starterkit/shared/permissions";
import { defaultReportSpec, type ReportSpec } from "@starterkit/shared/report-spec";
import type { InTx } from "../../kernel/db";
import { ApiError, notFound } from "../../kernel/errors";
import { likeEscape, one, pageQuery, pageRegistry, sortSql } from "../../kernel/pagination";
import { specHash } from "../../kernel/versions";
import { recordActivity } from "../audit";
import { currentMutationActor, type Ctx } from "../auth";
import { spaces, spaceAccessOf, withSpace } from "../spaces";
import { compileReport } from "./cells";
import { datasetFor, visibleDatasets } from "./registry";
import { activationProblem, auditSpec } from "./rules";
import { reportFiles, reportTemplates as templates, reportVersions as versions } from "./schema";

type Template = typeof templates.$inferSelect;
type Version = typeof versions.$inferSelect;
const scope = (ctx: Ctx) => ({ userId: ctx.user.id, spaceId: ctx.space!.id });
const inSpace = <T>(ctx: Ctx, fn: (tx: InTx) => Promise<T>) => withSpace({ userId: ctx.user.id, spaceIds: [ctx.space!.id] }, fn);
const templateDto = (r: Template) => ({ id: r.id, spaceId: r.spaceId, name: r.name, archived: r.archived,
  dataset: { key: r.datasetKey, version: r.datasetVersion }, createdAt: r.createdAt.toISOString() });
const versionSummary = (r: Omit<Version, "spec">) => ({ id: r.id, templateId: r.templateId, version: r.version, revision: r.revision,
  status: r.status, specHash: r.specHash, maker: r.maker, activatedAt: r.activatedAt?.toISOString() ?? null });
const versionDto = (r: Version): ReportVersionDto => ({ ...versionSummary(r), spec: r.spec });
const auditVersion = (r: Version) => ({ ...versionSummary(r), spec: auditSpec(r.spec) });
const target = (t: Template) => ({ type: "report_template", id: t.id, label: t.name });
const editable = (t: Template) => { if (t.archived) throw new ApiError("invalid_state", "Restore this archived template before editing it."); };

export async function templateRow(tx: InTx, ctx: Ctx, id: string, lock = false) {
  const q = tx.select().from(templates).where(and(eq(templates.spaceId, ctx.space!.id), eq(templates.id, id)));
  const [t] = lock ? await q.for("update") : await q;
  if (!t) throw notFound("template");
  return t;
}
export async function versionRow(tx: InTx, t: Template, id: string) {
  const [v] = await tx.select().from(versions).where(and(eq(versions.spaceId, t.spaceId), eq(versions.templateId, t.id), eq(versions.id, id)));
  if (!v) throw notFound("report version");
  return { ...v, spec: ReportSpecSchema.parse(v.spec) };
}
const draftAt = (v: Version, revision: number) => {
  if (v.status !== "draft") throw new ApiError("invalid_state", "Only a draft can change. Open a new draft to edit the active report.");
  if (v.revision !== revision) throw new ApiError("invalid_state", "This draft has newer changes. Reload the latest revision and reapply your edits.");
};
async function editor(tx: InTx, ctx: Ctx) {
  const actor = await currentMutationActor(tx, ctx, null, "request");
  const [space] = await tx.select({ status: spaces.status }).from(spaces).where(eq(spaces.id, ctx.space!.id)).for("share");
  if (!space || (!isSuperadmin(actor.user.roles) && !(await spaceAccessOf(tx, actor.user.id, ctx.space!.id)).can.has("report.edit"))) throw new ApiError("forbidden");
  if (space.status === "archived") throw new ApiError("space_archived");
  return actor;
}
function editTemplate<T>(ctx: Ctx, id: string, fn: (tx: InTx, t: Template, actor: Ctx) => Promise<T>) {
  return inSpace(ctx, async tx => {
    const t = await templateRow(tx, ctx, id, true);
    return fn(tx, t, await editor(tx, ctx));
  });
}
const insertVersion = async (tx: InTx, t: Template, version: number, spec: ReportSpec, maker: string) =>
  (await tx.insert(versions).values({ id: Bun.randomUUIDv7(), spaceId: t.spaceId, templateId: t.id, version, spec, specHash: specHash(spec), maker }).returning())[0]!;

export function datasetPage(ctx: Ctx, q: ReportDatasetListQuery) {
  return inSpace(ctx, async tx => {
    const term = q.q?.trim().toLowerCase() ?? "";
    const items = (await visibleDatasets(tx, scope(ctx))).filter(p => [p.label, p.key].some(s => s.toLowerCase().includes(term)));
    const key = q.sort?.endsWith("key") ? "key" : "label";
    const dir = q.sort?.startsWith("-") ? -1 : 1;
    items.sort((a, b) => dir * (a[key].localeCompare(b[key]) || a.key.localeCompare(b.key) || a.version - b.version));
    return pageRegistry(items, q);
  });
}
export function templatePage(ctx: Ctx, q: ReportTemplateListQuery) {
  return inSpace(ctx, tx => {
    const where = and(eq(templates.spaceId, ctx.space!.id), q.q?.trim() ? ilike(templates.name, `%${likeEscape(q.q.trim())}%`) : undefined);
    return pageQuery({ rows: tx.select().from(templates).where(where).$dynamic(), count: tx.select(one).from(templates).where(where).$dynamic(),
      orderBy: sortSql(q.sort, { name: sql`lower(${templates.name})`, createdAt: templates.createdAt }, "name", templates.id),
      query: q, map: templateDto, on: tx });
  });
}
export function templateDetail(ctx: Ctx, id: string) {
  return inSpace(ctx, async tx => {
    const t = await templateRow(tx, ctx, id);
    const history = await tx.select({ id: versions.id, templateId: versions.templateId, spaceId: versions.spaceId, version: versions.version,
      revision: versions.revision, status: versions.status, maker: versions.maker, activatedAt: versions.activatedAt, specHash: versions.specHash })
      .from(versions).where(and(eq(versions.spaceId, t.spaceId), eq(versions.templateId, t.id))).orderBy(desc(versions.version));
    return { ...templateDto(t), versions: history.map(versionSummary) };
  });
}
export function reportVersion(ctx: Ctx, id: string, versionId: string) {
  return inSpace(ctx, async tx => versionDto(await versionRow(tx, await templateRow(tx, ctx, id), versionId)));
}
export function createTemplate(ctx: Ctx, b: CreateReportTemplateBody) {
  return inSpace(ctx, async tx => {
    const actor = await editor(tx, ctx), provider = datasetFor(b.dataset.key, b.dataset.version);
    if (!provider) throw new ApiError("bad_request", "dataset: Select an available dataset version.");
    if (!await provider.authorize(tx, scope(ctx))) throw new ApiError("forbidden");
    const [t] = await tx.insert(templates).values({ id: Bun.randomUUIDv7(), spaceId: ctx.space!.id, name: b.name,
      datasetKey: provider.key, datasetVersion: provider.version }).returning();
    const spec = defaultReportSpec(b.initialColumns === "empty" ? b.dataset : provider);
    const v = await insertVersion(tx, t!, 1, spec, actor.user.id);
    await recordActivity(tx, actor, { action: "report.create", target: target(t!), after: { ...templateDto(t!), version: auditVersion(v) } });
    return { ...templateDto(t!), versions: [versionSummary(v)] };
  });
}
export function archiveTemplate(ctx: Ctx, id: string, archived: boolean) {
  return editTemplate(ctx, id, async (tx, t, actor) => {
    if (t.archived === archived) return templateDto(t);
    const [changed] = await tx.update(templates).set({ archived }).where(eq(templates.id, id)).returning();
    await recordActivity(tx, actor, { action: "report.archive", target: target(t), before: templateDto(t), after: templateDto(changed!) });
    return templateDto(changed!);
  });
}
export function newDraft(ctx: Ctx, id: string) {
  return editTemplate(ctx, id, async (tx, t, actor) => {
    editable(t);
    const candidates = await tx.select().from(versions).where(and(eq(versions.templateId, t.id), sql`${versions.status} in ('active','draft')`));
    if (candidates.some(v => v.status === "draft")) throw new ApiError("invalid_state", "Open the existing draft to continue editing.");
    const provider = datasetFor(t.datasetKey, t.datasetVersion);
    if (!provider || !await provider.authorize(tx, scope(ctx))) throw new ApiError("forbidden");
    const v = await insertVersion(tx, t, t.nextVersion, candidates[0] ? ReportSpecSchema.parse(candidates[0].spec) : defaultReportSpec(provider), actor.user.id);
    await tx.update(templates).set({ nextVersion: t.nextVersion + 1 }).where(eq(templates.id, t.id));
    await recordActivity(tx, actor, { action: "report.draft", target: target(t), after: auditVersion(v) });
    return versionDto(v);
  });
}
export function saveVersion(ctx: Ctx, id: string, versionId: string, b: SaveReportVersionBody) {
  return editTemplate(ctx, id, async (tx, t, actor) => {
    editable(t);
    const v = await versionRow(tx, t, versionId);
    draftAt(v, b.revision);
    const hash = specHash(b.spec), name = b.name ?? t.name;
    if (hash === v.specHash && name === t.name) return { revision: v.revision, version: versionDto(v) };
    if (name !== t.name) await tx.update(templates).set({ name }).where(eq(templates.id, id));
    const [saved] = await tx.update(versions).set({ spec: b.spec, specHash: hash, revision: v.revision + 1 })
      .where(and(eq(versions.id, v.id), eq(versions.revision, b.revision))).returning();
    await recordActivity(tx, actor, { action: "report.save", target: target(t), before: { name: t.name, version: auditVersion(v) },
      after: { name, version: auditVersion(saved!) } });
    return { revision: saved!.revision, version: versionDto(saved!) };
  });
}
export function activateVersion(ctx: Ctx, id: string, versionId: string, revision: number) {
  return editTemplate(ctx, id, async (tx, t, actor) => {
    editable(t);
    const v = await versionRow(tx, t, versionId);
    draftAt(v, revision);
    const provider = datasetFor(v.spec.dataset.key, v.spec.dataset.version);
    if (!provider) throw new ApiError("bad_request", "dataset: Select an available dataset version.");
    if (!await provider.authorize(tx, scope(ctx))) throw new ApiError("forbidden");
    const issue = activationProblem(t.name, v.spec, provider.fields);
    if (issue) throw new ApiError("bad_request", issue);
    const compiled = compileReport(v.spec, provider.fields);
    if (!compiled.ok) {
      const first = compiled.problems[0]!;
      throw new ApiError("bad_request", `${first.path}: ${first.message}`);
    }
    const [prior] = await tx.select().from(versions).where(and(eq(versions.templateId, id), eq(versions.status, "active")));
    if (prior) await tx.update(versions).set({ status: "retired", revision: prior.revision + 1 }).where(eq(versions.id, prior.id));
    const [activated] = await tx.update(versions).set({ status: "active", activatedAt: new Date(), revision: v.revision + 1 }).where(eq(versions.id, v.id)).returning();
    await tx.update(templates).set({ datasetKey: provider.key, datasetVersion: provider.version }).where(eq(templates.id, id));
    await recordActivity(tx, actor, { action: "report.activate", target: target(t),
      before: { version: auditVersion(v), previous: prior ? auditVersion(prior) : null, dataset: templateDto(t).dataset },
      after: { version: auditVersion(activated!), previous: prior ? auditVersion({ ...prior, status: "retired", revision: prior.revision + 1 }) : null, dataset: v.spec.dataset } });
    return versionDto(activated!);
  });
}
export function discardVersion(ctx: Ctx, id: string, versionId: string, revision: number) {
  return editTemplate(ctx, id, async (tx, t, actor) => {
    editable(t);
    const v = await versionRow(tx, t, versionId);
    draftAt(v, revision);
    await tx.update(reportFiles).set({ versionId: null }).where(eq(reportFiles.versionId, v.id));
    await tx.delete(versions).where(eq(versions.id, v.id));
    await recordActivity(tx, actor, { action: "report.discard", target: target(t), before: auditVersion(v) });
    return { ok: true };
  });
}
