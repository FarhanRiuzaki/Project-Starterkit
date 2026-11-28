// The workflow library (DEC-052, from the product fork) and the triggers' bindings. A workflow.manage holder edits a
// workflow's draft (only its maker saves it), another one publishes it (a Superadmin their own only by override, with a
// reason). A binding picks, per registered trigger, the workflow a change takes by rules on the trigger's fields;
// archiving a workflow a binding picks is refused.
import { conditionFields } from "@starterkit/shared/conditions";
import type { Page } from "@starterkit/shared/contracts/common";
import {
  type BindingSpec, ChainSpec, type ChainVersionDto, type CreateWorkflowBody, type ReviewVersionBody, type SaveBindingBody, type SaveChainBody,
  type TriggerDto, type TriggerListDto, type WorkflowDetailDto, type WorkflowListQuery, type WorkflowRowDto,
} from "@starterkit/shared/contracts/workflows";
import { and, eq, ilike, inArray, isNull, max, sql } from "drizzle-orm";
import { db, type InTx } from "../../kernel/db";
import { ApiError, isUniqueViolation, notFound } from "../../kernel/errors";
import { likeEscape, pageQuery, sortSql } from "../../kernel/pagination";
import { specHash } from "../../kernel/versions";
import { recordActivity } from "../audit";
import type { Ctx } from "../auth";
import { roles } from "../rbac";
import { allTriggers, type TriggerDef, triggerOf } from "./registry";
import { approvalBindings, workflows, workflowVersions } from "./schema";
import { assertMaker, reviewCode, reviewRule, userNames, type VersionRow, versionDto, versionPeople } from "./versions";

type Row = typeof workflowVersions.$inferSelect;
const EDITORS = "a workflow manager";
const canEdit = (ctx: Ctx) => ctx.perms.has("workflow.manage");
const target = (id: string, name: string) => ({ type: "workflow", id, label: name });
const DUPLICATE = "A workflow with this name exists. Pick another name.";
const named = async <T>(p: Promise<T>): Promise<T> => p.catch((e) => { throw isUniqueViolation(e) ? new ApiError("duplicate", DUPLICATE) : e; });
/** An unnamed draft's placeholder name, unique by its id, until the draft has one. */
const untitled = (id: string) => `Untitled workflow ${id.slice(-6)}`;

async function versionsOf(tx: InTx, workflowId: string) {
  const rows = await tx.select().from(workflowVersions).where(and(eq(workflowVersions.workflowId, workflowId), inArray(workflowVersions.status, ["draft", "in_review", "published"])));
  return { published: rows.find((r) => r.status === "published") ?? null, open: rows.find((r) => r.status === "draft" || r.status === "in_review") ?? null };
}
async function workflowOf(tx: InTx, id: string, lock = false) {
  const q = tx.select().from(workflows).where(eq(workflows.id, id));
  const [w] = lock ? await q.for("update") : await q;
  if (!w) throw notFound("workflow");
  return w;
}

/** Per workflow id, the triggers whose binding picks it and the rules that do ("Otherwise" for the fallback). */
async function bindingUses(tx: InTx): Promise<Map<string, { module: string; kind: string; label: string; rules: string[] }[]>> {
  const out = new Map<string, { module: string; kind: string; label: string; rules: string[] }[]>();
  for (const b of await tx.select().from(approvalBindings)) {
    const spec = b.spec as BindingSpec;
    const hits = new Map<string, string[]>();
    for (const r of spec.rules) hits.set(r.workflowId, [...(hits.get(r.workflowId) ?? []), r.name]);
    if (spec.otherwise) hits.set(spec.otherwise, [...(hits.get(spec.otherwise) ?? []), "Otherwise"]);
    const label = triggerOf(b.module, b.kind)?.label ?? `${b.module}.${b.kind}`;
    for (const [wid, rules] of hits) out.set(wid, [...(out.get(wid) ?? []), { module: b.module, kind: b.kind, label, rules }]);
  }
  return out;
}

/** GET /workflows: by name; each with its live and open version and how many triggers bind it. */
export function workflowPage(q: WorkflowListQuery): Promise<Page<WorkflowRowDto>> {
  return db.transaction(async (tx) => {
    const where = q.q ? ilike(workflows.name, `%${likeEscape(q.q)}%`) : undefined;
    const page = await pageQuery({
      rows: tx.select().from(workflows).where(where).$dynamic(), count: tx.select({ id: workflows.id }).from(workflows).where(where).$dynamic(),
      orderBy: sortSql(q.sort, { name: sql`lower(${workflows.name})`, createdAt: workflows.createdAt }, "name", workflows.id), query: q, map: (w) => w, on: tx,
    });
    const ids = page.items.map((w) => w.id);
    const versions = ids.length ? await tx.select().from(workflowVersions).where(and(inArray(workflowVersions.workflowId, ids), inArray(workflowVersions.status, ["draft", "in_review", "published"]))) : [];
    const uses = await bindingUses(tx);
    const items = page.items.map((w): WorkflowRowDto => {
      const pub = versions.find((v) => v.workflowId === w.id && v.status === "published");
      const open = versions.find((v) => v.workflowId === w.id && v.status !== "published");
      const spec = (pub ?? open)?.spec as ChainSpec | undefined;
      return {
        id: w.id, name: w.name, levels: spec?.levels.length ?? 0, levelNames: spec?.levels.map((l) => l.name) ?? [], archived: !!w.archivedAt,
        published: pub ? { version: pub.version, decidedAt: pub.decidedAt?.toISOString() ?? null } : null,
        open: open ? { version: open.version, status: open.status as "draft" | "in_review", updatedAt: open.updatedAt.toISOString() } : null,
        bindings: uses.get(w.id)?.length ?? 0, updatedAt: ((open ?? pub)?.updatedAt ?? w.createdAt).toISOString(),
      };
    });
    return { ...page, items };
  });
}

async function detail(tx: InTx, ctx: Ctx, id: string): Promise<WorkflowDetailDto> {
  const w = await workflowOf(tx, id);
  const { published, open } = await versionsOf(tx, id);
  const named = [published, open].flatMap((r) => (r ? (r.spec as ChainSpec).levels.flatMap((l) => l.groups.flatMap((g) => g.users)) : []));
  const n = await userNames(tx, [...named, ...versionPeople(published), ...versionPeople(open)]);
  const roleNames = (await tx.select({ name: roles.name }).from(roles).orderBy(sql`lower(${roles.name})`)).map((r) => r.name);
  const { blocked, overrideOnly } = reviewRule(ctx, open as VersionRow | null, canEdit(ctx), EDITORS);
  return {
    id: w.id, name: w.name, archived: !!w.archivedAt, roles: roleNames,
    published: published ? versionDto<ChainSpec>(published, n) as ChainVersionDto : null, open: open ? versionDto<ChainSpec>(open, n) as ChainVersionDto : null,
    people: [...new Set(named)].map((u) => ({ id: u, name: n.get(u) ?? null })), usedBy: (await bindingUses(tx)).get(id) ?? [],
    canEdit: canEdit(ctx), reviewBlocked: blocked, overrideOnly,
  };
}
/** GET /workflows/{id}. */
export const workflowDetail = (ctx: Ctx, id: string) => db.transaction((tx) => detail(tx, ctx, id));

/** POST /workflows: a new workflow and its first draft (named, or a placeholder name until the draft has one). */
export async function createWorkflow(ctx: Ctx, b: CreateWorkflowBody): Promise<WorkflowDetailDto> {
  const id = Bun.randomUUIDv7();
  const name = b.spec.name || untitled(id);
  await named(db.transaction(async (tx) => {
    await tx.insert(workflows).values({ id, name });
    await tx.insert(workflowVersions).values({ id: Bun.randomUUIDv7(), workflowId: id, version: 1, status: "draft", spec: b.spec, makerId: ctx.user.id });
    await recordActivity(tx, ctx, { action: "workflow.create", target: target(id, name), after: { name, levels: b.spec.levels.length } });
  }));
  return workflowDetail(ctx, id);
}

/** POST /workflows/{id}/draft: a new draft from the live version, unless one is open. */
export async function startWorkflowDraft(ctx: Ctx, id: string): Promise<WorkflowDetailDto> {
  await db.transaction(async (tx) => {
    const w = await workflowOf(tx, id, true);
    if (w.archivedAt) throw new ApiError("invalid_state", "This workflow is archived.");
    const { published, open } = await versionsOf(tx, id);
    if (open) throw new ApiError("invalid_state", open.status === "draft" ? "A draft of this workflow is open already." : "A version of this workflow waits for approval.");
    const [m] = await tx.select({ v: max(workflowVersions.version) }).from(workflowVersions).where(eq(workflowVersions.workflowId, id));
    const version = (m?.v ?? 0) + 1;
    await tx.insert(workflowVersions).values({ id: Bun.randomUUIDv7(), workflowId: id, version, status: "draft", spec: published!.spec, makerId: ctx.user.id });
    await recordActivity(tx, ctx, { action: "workflow.save", target: target(id, w.name), after: { version, from: published?.version ?? null } });
  });
  return workflowDetail(ctx, id);
}

/** The open version, locked; 409 when none. */
async function draftOf(tx: InTx, id: string): Promise<Row> {
  const [d] = await tx.select().from(workflowVersions).where(and(eq(workflowVersions.workflowId, id), inArray(workflowVersions.status, ["draft", "in_review"]))).for("update");
  if (!d) throw new ApiError("invalid_state", "This workflow has no open draft. Start one first.");
  return d;
}
const hasPublished = async (tx: InTx, id: string) => (await tx.select({ id: workflowVersions.id }).from(workflowVersions).where(and(eq(workflowVersions.workflowId, id), eq(workflowVersions.status, "published")))).length > 0;

/** PATCH /workflows/{id}/draft (autosave); no entry when nothing changed. A never-published workflow takes the draft's name. */
export async function saveWorkflowDraft(ctx: Ctx, id: string, b: SaveChainBody): Promise<WorkflowDetailDto> {
  await named(db.transaction(async (tx) => {
    const w = await workflowOf(tx, id, true);
    const d = await draftOf(tx, id);
    if (d.status !== "draft") throw new ApiError("invalid_state", "This version waits for approval and can't change. Ask for it back to edit it.");
    await assertMaker(tx, ctx, d);
    if (specHash(d.spec) === specHash(b.spec)) return;
    await tx.update(workflowVersions).set({ spec: b.spec, updatedAt: sql`now()`, reviewComment: null }).where(eq(workflowVersions.id, d.id));
    // a draft may be unnamed while it is written: the workflow keeps its last name until the draft has one
    if (b.spec.name && !(await hasPublished(tx, id)) && w.name !== b.spec.name) await tx.update(workflows).set({ name: b.spec.name }).where(eq(workflows.id, id));
    await recordActivity(tx, ctx, { action: "workflow.save", target: target(id, b.spec.name || w.name), after: { version: d.version, levels: b.spec.levels.length } });
  }));
  return workflowDetail(ctx, id);
}

/** POST /workflows/{id}/draft/submit: the draft must be complete (named, every group naming someone). */
export async function submitWorkflowDraft(ctx: Ctx, id: string): Promise<WorkflowDetailDto> {
  await db.transaction(async (tx) => {
    const w = await workflowOf(tx, id, true);
    const d = await draftOf(tx, id);
    if (d.status !== "draft") throw new ApiError("invalid_state", "This version waits for approval already.");
    const spec = d.spec as ChainSpec;
    if (!spec.name.trim()) throw new ApiError("invalid_state", "Name the workflow to send it for approval.");
    for (const [li, l] of spec.levels.entries()) {
      const gi = l.groups.findIndex((g) => g.roles.length + g.users.length === 0);
      if (gi >= 0) throw new ApiError("invalid_state", `Pick who approves level ${li + 1}, group ${gi + 1} to send it for approval.`);
    }
    ChainSpec.parse(spec);
    await tx.update(workflowVersions).set({ status: "in_review", submittedBy: ctx.user.id, submittedAt: sql`now()`, updatedAt: sql`now()` }).where(eq(workflowVersions.id, d.id));
    await recordActivity(tx, ctx, { action: "workflow.submit", target: target(id, w.name), after: { version: d.version } });
  });
  return workflowDetail(ctx, id);
}

/** POST /workflows/{id}/draft/discard (its maker only): the draft goes; a workflow never published goes with it. Answers null then. */
export async function discardWorkflowDraft(ctx: Ctx, id: string): Promise<WorkflowDetailDto | null> {
  const gone = await db.transaction(async (tx) => {
    const w = await workflowOf(tx, id, true);
    const d = await draftOf(tx, id);
    if (d.status !== "draft") throw new ApiError("invalid_state", "This version waits for approval. Send it back to discard it.");
    await assertMaker(tx, ctx, d);
    await tx.delete(workflowVersions).where(eq(workflowVersions.id, d.id));
    const last = !(await hasPublished(tx, id));
    if (last) {
      if ((await bindingUses(tx)).has(id)) throw new ApiError("invalid_state", "A binding picks this workflow. Change the binding first.");
      await tx.delete(workflows).where(eq(workflows.id, id));
    }
    await recordActivity(tx, ctx, { action: "workflow.discard", target: target(id, w.name), before: { version: d.version } });
    return last;
  });
  return gone ? null : workflowDetail(ctx, id);
}

/** POST /workflows/{id}/review/approve|reject. Publishing names the workflow after its new version. */
export async function reviewWorkflowDraft(ctx: Ctx, id: string, b: ReviewVersionBody, how: "approve" | "reject"): Promise<WorkflowDetailDto> {
  await named(db.transaction(async (tx) => {
    const w = await workflowOf(tx, id, true);
    const d = await draftOf(tx, id);
    const { blocked, overrideOnly } = reviewRule(ctx, d as VersionRow, canEdit(ctx), EDITORS);
    if (blocked) throw new ApiError(reviewCode(ctx, d as VersionRow), blocked);
    const comment = b.comment?.trim() || null;
    if (overrideOnly && (!b.override || !comment)) throw new ApiError("self_approval", "You made this version. A Superadmin publishes their own version only by override, with a reason.");
    const spec = d.spec as ChainSpec;
    if (how === "reject") {
      if (!comment) throw new ApiError("bad_request", "Say why it goes back.");
      await tx.update(workflowVersions).set({ status: "draft", reviewComment: comment, decidedBy: ctx.user.id, decidedAt: sql`now()`, updatedAt: sql`now()` }).where(eq(workflowVersions.id, d.id));
      await recordActivity(tx, ctx, { action: "workflow.reject", target: target(id, spec.name), after: { version: d.version, comment } });
      return;
    }
    if (w.archivedAt) throw new ApiError("invalid_state", "This workflow is archived. Its versions can't be published.");
    await tx.update(workflowVersions).set({ status: "retired", updatedAt: sql`now()` }).where(and(eq(workflowVersions.workflowId, id), eq(workflowVersions.status, "published")));
    await tx.update(workflowVersions).set({
      status: "published", decidedBy: ctx.user.id, decidedAt: sql`now()`, reviewComment: overrideOnly ? null : comment, overrideReason: overrideOnly ? comment : null, updatedAt: sql`now()`,
    }).where(eq(workflowVersions.id, d.id));
    await tx.update(workflows).set({ name: spec.name }).where(eq(workflows.id, id));
    await recordActivity(tx, ctx, { action: "workflow.publish", target: target(id, spec.name), after: { version: d.version, ...(overrideOnly ? { override: comment } : comment ? { comment } : {}) } });
  }));
  return workflowDetail(ctx, id);
}

/**
 * POST /workflows/{id}/archive: refused while a binding picks it. The workflow's row is locked first; a binding save
 * reads the workflows it picks FOR SHARE, so one waits for the other.
 */
export async function archiveWorkflow(ctx: Ctx, id: string): Promise<WorkflowDetailDto> {
  await db.transaction(async (tx) => {
    const w = await workflowOf(tx, id, true);
    if (w.archivedAt) return;
    const uses = (await bindingUses(tx)).get(id);
    if (uses?.length) throw new ApiError("invalid_state", `Bindings still pick this workflow: ${uses.map((u) => u.label).join(", ")}. Change them first.`);
    await tx.update(workflows).set({ archivedAt: sql`now()` }).where(and(eq(workflows.id, id), isNull(workflows.archivedAt)));
    await recordActivity(tx, ctx, { action: "workflow.archive", target: target(id, w.name), before: { archived: false }, after: { archived: true } });
  });
  return workflowDetail(ctx, id);
}

// ---- triggers and bindings ----
async function triggerDto(tx: InTx, def: TriggerDef, row: typeof approvalBindings.$inferSelect | undefined): Promise<TriggerDto> {
  const base = { module: def.module, kind: def.kind, label: def.label, description: def.description, fields: def.fields.map((f) => ({ ...f, ...(f.options ? { options: [...f.options] } : {}) })) };
  if (!row) return { ...base, binding: null };
  const spec = row.spec as BindingSpec;
  const ids = [...new Set([...spec.rules.map((r) => r.workflowId), ...(spec.otherwise ? [spec.otherwise] : [])])];
  const ws = ids.length ? await tx.select().from(workflows).where(inArray(workflows.id, ids)) : [];
  const live = ids.length ? new Set((await tx.select({ id: workflowVersions.workflowId }).from(workflowVersions).where(and(inArray(workflowVersions.workflowId, ids), eq(workflowVersions.status, "published")))).map((v) => v.id)) : new Set<string>();
  const n = await userNames(tx, [row.updatedBy]);
  return {
    ...base,
    binding: {
      spec, updatedBy: row.updatedBy ? { id: row.updatedBy, name: n.get(row.updatedBy) ?? null } : null, updatedAt: row.updatedAt.toISOString(),
      workflows: ws.map((w) => ({ id: w.id, name: w.name, live: live.has(w.id), archived: !!w.archivedAt })),
    },
  };
}

/** GET /approval-triggers: every registered trigger with its binding. */
export function triggerList(): Promise<TriggerListDto> {
  return db.transaction(async (tx) => {
    const rows = await tx.select().from(approvalBindings);
    const items = [];
    for (const def of allTriggers()) items.push(await triggerDto(tx, def, rows.find((r) => r.module === def.module && r.kind === def.kind)));
    return { items };
  });
}

function registered(module: string, kind: string): TriggerDef {
  const def = triggerOf(module, kind);
  if (!def) throw notFound("trigger");
  return def;
}

/**
 * PUT /approval-triggers/{module}/{kind}: the binding, checked against the trigger's fields and the library (each
 * workflow it picks exists with a live version and isn't archived, read FOR SHARE so an archive in flight finishes first).
 */
export async function saveBinding(ctx: Ctx, module: string, kind: string, b: SaveBindingBody): Promise<TriggerDto> {
  const def = registered(module, kind);
  return db.transaction(async (tx) => {
    const keys = new Set(def.fields.map((f) => f.key));
    for (const r of b.spec.rules) {
      const unknown = conditionFields(r.when).find((f) => !keys.has(f));
      if (unknown) throw new ApiError("bad_request", `The rule “${r.name}” tests a field this change doesn't offer. Pick one of its fields.`);
    }
    const ids = [...new Set([...b.spec.rules.map((r) => r.workflowId), ...(b.spec.otherwise ? [b.spec.otherwise] : [])])];
    const ws = await tx.select().from(workflows).where(inArray(workflows.id, ids)).for("share");
    const live = new Set((await tx.select({ id: workflowVersions.workflowId }).from(workflowVersions).where(and(inArray(workflowVersions.workflowId, ids), eq(workflowVersions.status, "published")))).map((v) => v.id));
    for (const id of ids) {
      const w = ws.find((x) => x.id === id);
      if (!w) throw new ApiError("bad_request", "A rule picks a workflow that doesn't exist. Pick another one.");
      if (w.archivedAt) throw new ApiError("invalid_state", `The workflow “${w.name}” is archived. Pick another one.`);
      if (!live.has(id)) throw new ApiError("invalid_state", `The workflow “${w.name}” has no published version yet. Publish it first.`);
    }
    const [cur] = await tx.select().from(approvalBindings).where(and(eq(approvalBindings.module, module), eq(approvalBindings.kind, kind))).for("update");
    if (!cur || specHash(cur.spec) !== specHash(b.spec)) {
      await tx.insert(approvalBindings).values({ module, kind, spec: b.spec, updatedBy: ctx.user.id })
        .onConflictDoUpdate({ target: [approvalBindings.module, approvalBindings.kind], set: { spec: b.spec, updatedBy: ctx.user.id, updatedAt: sql`now()` } });
      await recordActivity(tx, ctx, { action: "binding.save", target: { type: "approval_binding", id: `${module}.${kind}`, label: def.label }, before: cur ? { spec: cur.spec } : undefined, after: { spec: b.spec } });
    }
    const [row] = await tx.select().from(approvalBindings).where(and(eq(approvalBindings.module, module), eq(approvalBindings.kind, kind)));
    return triggerDto(tx, def, row);
  });
}

/** DELETE /approval-triggers/{module}/{kind}: the trigger is unbound (its change needs no approval); waiting requests keep their chain. */
export async function deleteBinding(ctx: Ctx, module: string, kind: string): Promise<TriggerDto> {
  const def = registered(module, kind);
  return db.transaction(async (tx) => {
    const [gone] = await tx.delete(approvalBindings).where(and(eq(approvalBindings.module, module), eq(approvalBindings.kind, kind))).returning();
    if (gone) await recordActivity(tx, ctx, { action: "binding.delete", target: { type: "approval_binding", id: `${module}.${kind}`, label: def.label }, before: { spec: gone.spec } });
    return triggerDto(tx, def, undefined);
  });
}
