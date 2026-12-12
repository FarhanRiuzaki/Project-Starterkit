import { and, desc, eq, ilike, inArray, sql } from "drizzle-orm";
import type {
  CreateMappingBody,
  MappingListQuery,
  MappingPreviewDto,
  MappingSourceListQuery,
  MappingSpec,
  PreviewMappingBody,
  ReviewMappingVersionBody,
} from "@starterkit/shared/contracts/mappings";
import { previewPayload } from "@starterkit/shared/mapping";
import type { InTx } from "../../kernel/db";
import { ApiError, notFound } from "../../kernel/errors";
import { likeEscape, one, pageQuery, pageRegistry, sortSql } from "../../kernel/pagination";
import { specHash } from "../../kernel/versions";
import { assertMaker, reviewCode, reviewRule } from "../approvals";
import { recordActivity } from "../audit";
import type { Ctx } from "../auth";
import { inSpace, mappingRow, requestActor, versionRow, type MappingPermission } from "./access";
import { notifyMapping } from "./notifications";
import { registeredMappingSources } from "./registry";
import { checkRevision, requireEditable } from "./rules";
import { checkedFields, evaluateMapping, validatedPayload } from "./validation";
import { mappings as m, mappingVersions as v } from "./schema";

type Definition = typeof m.$inferSelect;
type Version = typeof v.$inferSelect;
const dto = (r: Definition) => ({ id: r.id, spaceId: r.spaceId, name: r.name, archived: r.archived, createdAt: r.createdAt.toISOString() });
const summary = (r: Omit<Version, "spec">) => ({
  id: r.id,
  mappingId: r.mappingId,
  version: r.version,
  revision: r.revision,
  status: r.status,
  makerId: r.makerId,
  submittedBy: r.submittedBy,
  submittedAt: r.submittedAt?.toISOString() ?? null,
  decidedBy: r.decidedBy,
  decidedAt: r.decidedAt?.toISOString() ?? null,
  reviewComment: r.reviewComment,
  overrideReason: r.overrideReason,
  specHash: r.specHash,
});
const versionDto = (r: Version) => ({ ...summary(r), spec: r.spec });
const target = (r: Definition) => ({ type: "mapping", id: r.id, label: r.name });
const stamp = (r: Version) => ({ versionId: r.id, version: r.version, revision: r.revision, status: r.status, specHash: r.specHash });
const scope = (ctx: Ctx) => ({ spaceId: ctx.space!.id, userId: ctx.user.id });

export function sourcePage(q: MappingSourceListQuery) {
  const term = q.q?.trim().toLowerCase() ?? "",
    key = q.sort?.endsWith("key") ? "key" : "label",
    dir = q.sort?.startsWith("-") ? -1 : 1;
  const items = [...registeredMappingSources()]
    .filter((s) => [s.label, s.key].some((k) => k.toLowerCase().includes(term)))
    .map(({ key, version, label, fields }) => ({ key, version, label, fields }))
    .sort((a, b) => dir * (a[key].localeCompare(b[key]) || a.key.localeCompare(b.key) || a.version - b.version));
  return pageRegistry(items, q);
}
export function mappingPage(ctx: Ctx, q: MappingListQuery) {
  return inSpace(ctx, (tx) => {
    const where = and(eq(m.spaceId, ctx.space!.id), q.q ? ilike(m.name, "%" + likeEscape(q.q) + "%") : undefined);
    return pageQuery({
      rows: tx.select().from(m).where(where).$dynamic(),
      count: tx.select(one).from(m).where(where).$dynamic(),
      orderBy: sortSql(q.sort, { name: sql`lower(${m.name})`, createdAt: m.createdAt }, "name", m.id),
      query: q,
      map: dto,
      on: tx,
    });
  });
}
export function mappingDetail(ctx: Ctx, id: string) {
  return inSpace(ctx, async (tx) => {
    const row = await mappingRow(tx, ctx.space!.id, id);
    const history = await tx
      .select({
        id: v.id,
        mappingId: v.mappingId,
        spaceId: v.spaceId,
        version: v.version,
        revision: v.revision,
        status: v.status,
        makerId: v.makerId,
        submittedBy: v.submittedBy,
        submittedAt: v.submittedAt,
        decidedBy: v.decidedBy,
        decidedAt: v.decidedAt,
        reviewComment: v.reviewComment,
        overrideReason: v.overrideReason,
        specHash: v.specHash,
        bindingId: v.bindingId,
        reviewSubject: v.reviewSubject,
      })
      .from(v)
      .where(and(eq(v.spaceId, row.spaceId), eq(v.mappingId, id)))
      .orderBy(desc(v.version));
    return { ...dto(row), versions: history.map(summary) };
  });
}
export function getVersion(ctx: Ctx, id: string, versionId: string) {
  return inSpace(ctx, async (tx) => versionDto(await versionRow(tx, ctx.space!.id, id, versionId)));
}
async function insertVersion(tx: InTx, row: Definition, version: number, spec: MappingSpec, makerId: string) {
  return (
    await tx
      .insert(v)
      .values({
        id: Bun.randomUUIDv7(),
        spaceId: row.spaceId,
        mappingId: row.id,
        bindingId: spec.operation.bindingId,
        version,
        spec,
        specHash: specHash(spec),
        makerId,
      })
      .returning()
  )[0]!;
}
function change<T>(ctx: Ctx, id: string, permission: MappingPermission, fn: (tx: InTx, row: Definition, actor: Ctx) => Promise<T>) {
  return inSpace(ctx, async (tx) => {
    const row = await mappingRow(tx, ctx.space!.id, id, true);
    return fn(tx, row, await requestActor(tx, ctx, row.spaceId, permission));
  });
}
export function createMapping(ctx: Ctx, b: CreateMappingBody) {
  return inSpace(ctx, async (tx) => {
    await checkedFields(tx, scope(ctx), b.spec);
    const actor = await requestActor(tx, ctx, ctx.space!.id, "mapping.edit");
    const row = (await tx.insert(m).values({ id: Bun.randomUUIDv7(), spaceId: ctx.space!.id, name: b.name }).returning())[0]!;
    const version = await insertVersion(tx, row, 1, b.spec, actor.user.id);
    await recordActivity(tx, actor, { action: "mapping.create", target: target(row), after: stamp(version) });
    return { ...dto(row), versions: [summary(version)] };
  });
}
export function archiveMapping(ctx: Ctx, id: string, archived: boolean) {
  return change(ctx, id, "mapping.edit", async (tx, row, actor) => {
    if (row.archived === archived) return dto(row);
    await tx.update(m).set({ archived }).where(eq(m.id, id));
    await recordActivity(tx, actor, {
      action: "mapping.archive",
      target: target(row),
      before: { archived: row.archived },
      after: { archived },
    });
    return dto({ ...row, archived });
  });
}
export function openDraft(ctx: Ctx, id: string) {
  return change(ctx, id, "mapping.edit", async (tx, row, actor) => {
    requireEditable(row);
    const rows = await tx
      .select()
      .from(v)
      .where(and(eq(v.mappingId, id), inArray(v.status, ["draft", "in_review", "published"])));
    if (rows.some((r) => r.status !== "published")) throw new ApiError("invalid_state", "Finish the existing draft or review first.");
    if (!rows[0]) throw new ApiError("invalid_state", "Create a mapping with an initial draft.");
    const draft = await insertVersion(tx, row, row.nextVersion, rows[0].spec, actor.user.id);
    await tx
      .update(m)
      .set({ nextVersion: row.nextVersion + 1 })
      .where(eq(m.id, id));
    await recordActivity(tx, actor, { action: "mapping.draft", target: target(row), after: stamp(draft) });
    return versionDto(draft);
  });
}
async function editableDraft(tx: InTx, row: Definition, id: string, revision: number, actor: Ctx) {
  requireEditable(row);
  const draft = await versionRow(tx, row.spaceId, row.id, id);
  checkRevision(draft, revision);
  if (draft.status !== "draft") throw new ApiError("invalid_state", "Only a draft can change.");
  await assertMaker(tx, actor, draft);
  return draft;
}
export function saveVersion(ctx: Ctx, id: string, versionId: string, b: { revision: number; spec: MappingSpec }) {
  return change(ctx, id, "mapping.edit", async (tx, row, actor) => {
    const draft = await editableDraft(tx, row, versionId, b.revision, actor);
    await checkedFields(tx, scope(actor), b.spec);
    await requestActor(tx, ctx, row.spaceId, "mapping.edit");
    const hash = specHash(b.spec);
    if (hash === draft.specHash) return versionDto(draft);
    const [saved] = await tx
      .update(v)
      .set({ spec: b.spec, specHash: hash, bindingId: b.spec.operation.bindingId, revision: b.revision + 1 })
      .where(and(eq(v.id, versionId), eq(v.revision, b.revision)))
      .returning();
    await recordActivity(tx, actor, { action: "mapping.save", target: target(row), before: stamp(draft), after: stamp(saved!) });
    return versionDto(saved!);
  });
}
export function discardVersion(ctx: Ctx, id: string, versionId: string, revision: number) {
  return change(ctx, id, "mapping.edit", async (tx, row, actor) => {
    const draft = await editableDraft(tx, row, versionId, revision, actor);
    await tx.delete(v).where(eq(v.id, versionId));
    const [remaining] = await tx.select(one).from(v).where(eq(v.mappingId, id)).limit(1);
    if (!remaining) await tx.delete(m).where(eq(m.id, id));
    await recordActivity(tx, actor, { action: "mapping.discard", target: target(row), before: stamp(draft) });
    return { ok: true };
  });
}
export function submitVersion(ctx: Ctx, id: string, versionId: string, b: { revision: number; subjectId: string }) {
  return change(ctx, id, "mapping.edit", async (tx, row, actor) => {
    const draft = await editableDraft(tx, row, versionId, b.revision, actor);
    await validatedPayload(tx, scope(actor), draft.spec, b.subjectId);
    await requestActor(tx, ctx, row.spaceId, "mapping.edit");
    const [sent] = await tx
      .update(v)
      .set({
        status: "in_review",
        revision: draft.revision + 1,
        submittedBy: actor.user.id,
        submittedAt: new Date(),
        reviewSubject: b.subjectId,
        decidedAt: null,
        decidedBy: null,
        reviewComment: null,
        overrideReason: null,
      })
      .where(eq(v.id, versionId))
      .returning();
    await recordActivity(tx, actor, { action: "mapping.submit", target: target(row), after: stamp(sent!) });
    await notifyMapping(tx, actor, "review", row, sent!.id + "/" + sent!.revision, actor.user.id);
    return versionDto(sent!);
  });
}
export function reviewVersion(ctx: Ctx, id: string, versionId: string, b: ReviewMappingVersionBody, how: "approve" | "reject") {
  return change(ctx, id, "mapping.publish", async (tx, row, actor) => {
    requireEditable(row);
    const draft = await versionRow(tx, row.spaceId, id, versionId);
    checkRevision(draft, b.revision);
    const rule = reviewRule(actor, draft, true, "a mapping publisher");
    if (rule.blocked) throw new ApiError(reviewCode(actor, draft), rule.blocked);
    if (rule.overrideOnly && (!b.override || !b.comment))
      throw new ApiError("self_approval", "An override of your own version requires a reason.");
    if (how === "reject" && !b.comment) throw new ApiError("bad_request", "Explain why the draft needs changes.");
    if (how === "approve") {
      await validatedPayload(tx, scope(actor), draft.spec, draft.reviewSubject!);
      const current = await requestActor(tx, ctx, row.spaceId, "mapping.publish");
      const decision = reviewRule(current, draft, true, "a mapping publisher");
      if (decision.blocked) throw new ApiError(reviewCode(current, draft), decision.blocked);
      await tx
        .update(v)
        .set({ status: "retired", revision: sql`${v.revision}+1` })
        .where(and(eq(v.mappingId, id), eq(v.status, "published")));
    }
    const [result] = await tx
      .update(v)
      .set({
        status: how === "approve" ? "published" : "draft",
        revision: b.revision + 1,
        decidedAt: new Date(),
        decidedBy: actor.user.id,
        reviewComment: b.comment ?? null,
        overrideReason: rule.overrideOnly ? b.comment : null,
      })
      .where(eq(v.id, versionId))
      .returning();
    await recordActivity(tx, actor, {
      action: how === "approve" ? "mapping.publish" : "mapping.reject",
      target: target(row),
      before: stamp(draft),
      after: { ...stamp(result!), overrideReason: result!.overrideReason },
    });
    await notifyMapping(tx, actor, how === "approve" ? "published" : "rejected", row, versionId + "/" + result!.revision, draft.makerId);
    return versionDto(result!);
  });
}
export function previewMapping(ctx: Ctx, versionId: string, b: PreviewMappingBody, mappingId?: string): Promise<MappingPreviewDto> {
  return inSpace(ctx, async (tx) => {
    const [version] = await tx
      .select()
      .from(v)
      .where(and(eq(v.spaceId, ctx.space!.id), eq(v.id, versionId), mappingId ? eq(v.mappingId, mappingId) : undefined));
    if (!version) throw notFound("mapping version");
    checkRevision(version, b.revision);
    const permission = b.spec ? "mapping.edit" : "mapping.view";
    await requestActor(tx, ctx, ctx.space!.id, permission);
    const result = await evaluateMapping(tx, scope(ctx), b.spec ?? version.spec, b.subjectId);
    await requestActor(tx, ctx, ctx.space!.id, permission);
    return result.ok
      ? { revision: version.revision, payload: previewPayload(result), trace: result.trace, problems: [] }
      : { revision: version.revision, payload: null, trace: [], problems: result.problems };
  });
}
