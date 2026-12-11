// The workflow library (DEC-052, from the product fork) and the triggers' bindings. A workflow.manage holder edits a
// workflow's draft (only its maker saves it), another one publishes it (a Superadmin their own only by override, with a
// reason). A binding picks, per registered trigger, the workflow a change takes by rules on the trigger's fields, and
// changes the same way (draft → another manager publishes); archiving a workflow a live binding picks is refused.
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
import { xactLock } from "../../kernel/locks";
import { assertWorkflowRoleReferences } from "./role-references";
import { specHash } from "../../kernel/versions";
import { recordActivity } from "../audit";
import { currentMutationActor, type Ctx, type MutationSource } from "../auth";
import { notify } from "../notifications";
import { roles } from "../rbac";
import { allTriggers, type TriggerDef, triggerOf } from "./registry";
import { approvalBindings, approvalBindingVersions, workflows, workflowVersions } from "./schema";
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

/** Immutable evidence, independent of the workflow/version/user rows after a discard or later rename. */
async function workflowSnapshot(tx: InTx, id: string, version: Row) {
  const w = await workflowOf(tx, id);
  const spec = version.spec as ChainSpec;
  const people = await userNames(tx, [...versionPeople(version), ...spec.levels.flatMap(l => l.groups.flatMap(g => g.users))]);
  return {
    ...versionDto<ChainSpec>(version, people), id, versionId: version.id,
    name: spec.name.trim() || w.name, workflowName: w.name, archived: !!w.archivedAt,
    createdAt: version.createdAt.toISOString(),
    people: [...people].map(([id, name]) => ({ id, name })),
  };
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
  // Keep the string options for existing clients while the paged picker supplies display names.
  const catalog = await tx.select({ name: roles.name, key: roles.key, locked: roles.locked }).from(roles).orderBy(sql`lower(${roles.name})`);
  const roleNames = [...new Set([...catalog.map(r => r.name), ...catalog.filter(r => !r.locked).map(r => "space:" + r.key)])];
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
export async function createWorkflow(actor: Ctx, b: CreateWorkflowBody, source: MutationSource = "request"): Promise<WorkflowDetailDto> {
  const id = Bun.randomUUIDv7();
  const name = b.spec.name || untitled(id);
  await named(db.transaction(async (tx) => {
    await xactLock(tx, "spaceAdmins");
    const ctx = await currentMutationActor(tx, actor, "workflow.manage", source);
    await assertWorkflowRoleReferences(tx, b.spec.levels);
    await tx.insert(workflows).values({ id, name });
    const [version] = await tx.insert(workflowVersions).values({ id: Bun.randomUUIDv7(), workflowId: id, version: 1, status: "draft", spec: b.spec, makerId: ctx.user.id }).returning();
    await recordActivity(tx, ctx, { action: "workflow.create", target: target(id, name), after: await workflowSnapshot(tx, id, version!) });
  }));
  return workflowDetail(actor, id);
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
    const [created] = await tx.insert(workflowVersions).values({ id: Bun.randomUUIDv7(), workflowId: id, version, status: "draft", spec: published!.spec, makerId: ctx.user.id }).returning();
    await recordActivity(tx, ctx, { action: "workflow.save", target: target(id, w.name), after: { ...await workflowSnapshot(tx, id, created!), from: published?.version ?? null } });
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
export async function saveWorkflowDraft(actor: Ctx, id: string, b: SaveChainBody): Promise<WorkflowDetailDto> {
  await named(db.transaction(async (tx) => {
    await xactLock(tx, "spaceAdmins");
    const w = await workflowOf(tx, id, true);
    const d = await draftOf(tx, id);
    const ctx = await currentMutationActor(tx, actor, "workflow.manage", "request");
    if (d.status !== "draft") throw new ApiError("invalid_state", "This version waits for approval and can't change. Ask for it back to edit it.");
    await assertMaker(tx, ctx, d);
    await assertWorkflowRoleReferences(tx, b.spec.levels);
    if (specHash(d.spec) === specHash(b.spec)) return;
    const before = await workflowSnapshot(tx, id, d);
    const [saved] = await tx.update(workflowVersions).set({ spec: b.spec, updatedAt: sql`now()`, reviewComment: null }).where(eq(workflowVersions.id, d.id)).returning();
    // a draft may be unnamed while it is written: the workflow keeps its last name until the draft has one
    if (b.spec.name && !(await hasPublished(tx, id)) && w.name !== b.spec.name) await tx.update(workflows).set({ name: b.spec.name }).where(eq(workflows.id, id));
    await recordActivity(tx, ctx, { action: "workflow.save", target: target(id, b.spec.name || w.name), before, after: await workflowSnapshot(tx, id, saved!) });
  }));
  return workflowDetail(actor, id);
}

/** POST /workflows/{id}/draft/submit: the draft must be complete (named, every group naming someone). */
export async function submitWorkflowDraft(actor: Ctx, id: string, source: MutationSource = "request"): Promise<WorkflowDetailDto> {
  const maker = await db.transaction(async (tx) => {
    await xactLock(tx, "spaceAdmins");
    const w = await workflowOf(tx, id, true);
    const d = await draftOf(tx, id);
    const ctx = await currentMutationActor(tx, actor, "workflow.manage", source);
    if (d.status !== "draft") throw new ApiError("invalid_state", "This version waits for approval already.");
    const spec = d.spec as ChainSpec;
    if (!spec.name.trim()) throw new ApiError("invalid_state", "Name the workflow to send it for approval.");
    for (const [li, l] of spec.levels.entries()) {
      const gi = l.groups.findIndex((g) => g.roles.length + g.users.length === 0);
      if (gi >= 0) throw new ApiError("invalid_state", `Pick who approves level ${li + 1}, group ${gi + 1} to send it for approval.`);
    }
    ChainSpec.parse(spec);
    await assertWorkflowRoleReferences(tx, spec.levels);
    const before = await workflowSnapshot(tx, id, d);
    const [sent] = await tx.update(workflowVersions).set({ status: "in_review", submittedBy: ctx.user.id, submittedAt: sql`now()`, updatedAt: sql`now()` }).where(eq(workflowVersions.id, d.id)).returning();
    await notify(tx, ctx, { type: "workflow.submitted", eventKey: `${d.id}:submit:${sent!.submittedAt!.toISOString()}`, subjectId: id, payload: { name: spec.name, makerId: d.makerId, version: d.version } });
    await recordActivity(tx, ctx, { action: "workflow.submit", target: target(id, spec.name || w.name), before, after: await workflowSnapshot(tx, id, sent!) });
    return ctx;
  });
  return workflowDetail(maker, id);
}

/** POST /workflows/{id}/draft/discard (its maker only): the draft goes; a workflow never published goes with it. Answers null then. */
export async function discardWorkflowDraft(ctx: Ctx, id: string): Promise<WorkflowDetailDto | null> {
  const gone = await db.transaction(async (tx) => {
    await workflowOf(tx, id, true);
    const d = await draftOf(tx, id);
    if (d.status !== "draft") throw new ApiError("invalid_state", "This version waits for approval. Send it back to discard it.");
    await assertMaker(tx, ctx, d);
    const before = await workflowSnapshot(tx, id, d);
    await tx.delete(workflowVersions).where(eq(workflowVersions.id, d.id));
    const last = !(await hasPublished(tx, id));
    if (last) {
      if ((await bindingUses(tx)).has(id)) throw new ApiError("invalid_state", "A binding picks this workflow. Change the binding first.");
      await tx.delete(workflows).where(eq(workflows.id, id));
    }
    await recordActivity(tx, ctx, { action: "workflow.discard", target: target(id, before.name), before });
    return last;
  });
  return gone ? null : workflowDetail(ctx, id);
}

/** POST /workflows/{id}/review/approve|reject. Publishing names the workflow after its new version. */
export async function reviewWorkflowDraft(actor: Ctx, id: string, b: ReviewVersionBody, how: "approve" | "reject", source: MutationSource = "request"): Promise<WorkflowDetailDto> {
  const reviewer = await named(db.transaction(async (tx) => {
    if (how === "approve") await xactLock(tx, "spaceAdmins");
    const w = await workflowOf(tx, id, true);
    const d = await draftOf(tx, id);
    const ctx = how === "approve" ? await currentMutationActor(tx, actor, "workflow.manage", source) : actor;
    const { blocked, overrideOnly } = reviewRule(ctx, d as VersionRow, canEdit(ctx), EDITORS);
    if (blocked) throw new ApiError(reviewCode(ctx, d as VersionRow), blocked);
    const comment = b.comment?.trim() || null;
    if (overrideOnly && (!b.override || !comment)) throw new ApiError("self_approval", "You made this version. A Superadmin publishes their own version only by override, with a reason.");
    const spec = d.spec as ChainSpec;
    const before = await workflowSnapshot(tx, id, d);
    if (how === "reject") {
      if (!comment) throw new ApiError("bad_request", "Say why it goes back.");
      const [rejected] = await tx.update(workflowVersions).set({ status: "draft", reviewComment: comment, decidedBy: ctx.user.id, decidedAt: sql`now()`, updatedAt: sql`now()` }).where(eq(workflowVersions.id, d.id)).returning();
      await notify(tx, ctx, { type: "workflow.rejected", eventKey: `${d.id}:reject:${rejected!.decidedAt!.toISOString()}`, subjectId: id, payload: { name: spec.name, makerId: d.makerId, version: d.version } });
      await recordActivity(tx, ctx, { action: "workflow.reject", target: target(id, spec.name), before, after: await workflowSnapshot(tx, id, rejected!) });
      return ctx;
    }
    if (w.archivedAt) throw new ApiError("invalid_state", "This workflow is archived. Its versions can't be published.");
    await assertWorkflowRoleReferences(tx, spec.levels);
    await tx.update(workflowVersions).set({ status: "retired", updatedAt: sql`now()` }).where(and(eq(workflowVersions.workflowId, id), eq(workflowVersions.status, "published")));
    const [published] = await tx.update(workflowVersions).set({
      status: "published", decidedBy: ctx.user.id, decidedAt: sql`now()`, reviewComment: overrideOnly ? null : comment, overrideReason: overrideOnly ? comment : null, updatedAt: sql`now()`,
    }).where(eq(workflowVersions.id, d.id)).returning();
    await tx.update(workflows).set({ name: spec.name }).where(eq(workflows.id, id));
    await notify(tx, ctx, { type: "workflow.published", eventKey: `${d.id}:publish`, subjectId: id, payload: { name: spec.name, makerId: d.makerId, version: d.version } });
    await recordActivity(tx, ctx, { action: "workflow.publish", target: target(id, spec.name), before, after: await workflowSnapshot(tx, id, published!) });
    return ctx;
  }));
  return workflowDetail(reviewer, id);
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
// A binding changes like a workflow version (maker-checker): a workflow.manage holder writes a draft (its maker only),
// sends it, another one publishes it (a Superadmin their own only by override); until then the live binding stays.
// Removing the binding is such a change too: a draft with no rule and no otherwise (REMOVAL).
type BindingRow = typeof approvalBindingVersions.$inferSelect;
const RULES_EDITORS = "a workflow manager";
const isRemoval = (spec: BindingSpec) => !spec.rules.length && !spec.otherwise;
const bindingTarget = (def: TriggerDef) => ({ type: "approval_binding", id: `${def.module}.${def.kind}`, label: def.label });
const ofTrigger = (t: { module: string; kind: string }) => and(eq(approvalBindingVersions.module, t.module), eq(approvalBindingVersions.kind, t.kind));
const ids = (spec: BindingSpec) => [...new Set([...spec.rules.map((r) => r.workflowId), ...(spec.otherwise ? [spec.otherwise] : [])])];

/** The workflows `ids` names, with whether each is live and archived. */
async function workflowNames(tx: InTx, wids: string[]) {
  if (!wids.length) return [];
  const ws = await tx.select().from(workflows).where(inArray(workflows.id, wids));
  const live = new Set((await tx.select({ id: workflowVersions.workflowId }).from(workflowVersions).where(and(inArray(workflowVersions.workflowId, wids), eq(workflowVersions.status, "published")))).map((v) => v.id));
  return ws.map((w) => ({ id: w.id, name: w.name, live: live.has(w.id), archived: !!w.archivedAt }));
}

async function triggerDto(tx: InTx, ctx: Ctx, def: TriggerDef, row: typeof approvalBindings.$inferSelect | undefined, open: BindingRow | undefined): Promise<TriggerDto> {
  const base = { module: def.module, kind: def.kind, scope: def.scope ?? "global" as const, label: def.label, description: def.description, fields: def.fields.map((f) => ({ ...f, ...(f.options ? { options: [...f.options] } : {}) })) };
  const n = await userNames(tx, [row?.updatedBy ?? null, ...versionPeople((open as VersionRow | undefined) ?? null)]);
  const { blocked, overrideOnly } = reviewRule(ctx, (open as VersionRow | undefined) ?? null, canEdit(ctx), RULES_EDITORS, "change");
  const spec = row?.spec as BindingSpec | undefined;
  return {
    ...base,
    binding: row && spec ? {
      spec, updatedBy: row.updatedBy ? { id: row.updatedBy, name: n.get(row.updatedBy) ?? null } : null, updatedAt: row.updatedAt.toISOString(), workflows: await workflowNames(tx, ids(spec)),
    } : null,
    open: open ? { ...versionDto<BindingSpec>(open as VersionRow, n), workflows: await workflowNames(tx, ids(open.spec as BindingSpec)) } : null,
    canEdit: canEdit(ctx), reviewBlocked: blocked, overrideOnly,
  };
}

/** The live binding and the open change of `def`; the change locked when `lock`. */
async function bindingOf(tx: InTx, def: TriggerDef, lock = false) {
  const [live] = await tx.select().from(approvalBindings).where(and(eq(approvalBindings.module, def.module), eq(approvalBindings.kind, def.kind)));
  const q = tx.select().from(approvalBindingVersions).where(and(ofTrigger(def), inArray(approvalBindingVersions.status, ["draft", "in_review"])));
  const [open] = lock ? await q.for("update") : await q;
  return { live, open };
}
const answer = async (tx: InTx, ctx: Ctx, def: TriggerDef) => { const { live, open } = await bindingOf(tx, def); return triggerDto(tx, ctx, def, live, open); };

/** GET /approval-triggers: every registered trigger with its live binding and open change. */
export function triggerList(ctx: Ctx): Promise<TriggerListDto> {
  return db.transaction(async (tx) => {
    const items = [];
    for (const def of allTriggers()) items.push(await answer(tx, ctx, def));
    return { items };
  });
}

function registered(module: string, kind: string): TriggerDef {
  const def = triggerOf(module, kind);
  if (!def) throw notFound("trigger");
  return def;
}

/**
 * Lock the workflows a binding references in UUID order, after its open version. Archive takes the workflow row
 * for update. A publisher also locks the live binding before it rechecks the reviewer and validates the references.
 */
async function lockBindingWorkflows(tx: InTx, spec: BindingSpec) {
  const wids = ids(spec);
  if (!wids.length) return [];
  return tx.select().from(workflows).where(inArray(workflows.id, wids)).orderBy(workflows.id).for("share");
}

async function checkSpec(tx: InTx, def: TriggerDef, spec: BindingSpec, ws: (typeof workflows.$inferSelect)[]): Promise<void> {
  const keys = new Set(def.fields.map((f) => f.key));
  for (const r of spec.rules) {
    const unknown = conditionFields(r.when).find((f) => !keys.has(f));
    if (unknown) throw new ApiError("bad_request", `The rule “${r.name}” tests a field this change doesn't offer. Pick one of its fields.`);
  }
  const wids = ids(spec);
  if (!wids.length) return;
  const live = new Set((await tx.select({ id: workflowVersions.workflowId }).from(workflowVersions).where(and(inArray(workflowVersions.workflowId, wids), eq(workflowVersions.status, "published")))).map((v) => v.id));
  for (const id of wids) {
    const w = ws.find((x) => x.id === id);
    if (!w) throw new ApiError("bad_request", "A rule picks a workflow that doesn't exist. Pick another one.");
    if (w.archivedAt) throw new ApiError("invalid_state", `The workflow “${w.name}” is archived. Pick another one.`);
    if (!live.has(id)) throw new ApiError("invalid_state", `The workflow “${w.name}” has no published version yet. Publish it first.`);
  }
}

/** Writes `spec` into the trigger's draft (a new draft when none is open); its maker only. True when it changed. */
async function writeDraft(tx: InTx, ctx: Ctx, def: TriggerDef, spec: BindingSpec): Promise<{ version: number; changed: boolean }> {
  const { open } = await bindingOf(tx, def, true);
  await checkSpec(tx, def, spec, await lockBindingWorkflows(tx, spec));
  if (open?.status === "in_review") throw new ApiError("invalid_state", "These rules wait for approval and can't change. Ask for them back to edit them.");
  if (open) {
    await assertMaker(tx, ctx, open);
    if (specHash(open.spec) === specHash(spec)) return { version: open.version, changed: false };
    await tx.update(approvalBindingVersions).set({ spec, updatedAt: sql`now()`, reviewComment: null }).where(eq(approvalBindingVersions.id, open.id));
    return { version: open.version, changed: true };
  }
  const [m] = await tx.select({ v: max(approvalBindingVersions.version) }).from(approvalBindingVersions).where(ofTrigger(def));
  const version = (m?.v ?? 0) + 1;
  await tx.insert(approvalBindingVersions).values({ id: Bun.randomUUIDv7(), module: def.module, kind: def.kind, version, status: "draft", spec, makerId: ctx.user.id });
  return { version, changed: true };
}

/** PUT /approval-triggers/{module}/{kind}: the binding's draft, checked; the live binding stays until it is published. */
export async function saveBinding(ctx: Ctx, module: string, kind: string, b: SaveBindingBody): Promise<TriggerDto> {
  const def = registered(module, kind);
  return db.transaction(async (tx) => {
    const { version, changed } = await writeDraft(tx, ctx, def, b.spec);
    if (changed) await recordActivity(tx, ctx, { action: "binding.save", target: bindingTarget(def), after: { version, spec: b.spec } });
    return answer(tx, ctx, def);
  });
}

/** DELETE /approval-triggers/{module}/{kind}: a draft that removes the binding (the change then needs no approval), reviewed like any other. */
export async function deleteBinding(ctx: Ctx, module: string, kind: string): Promise<TriggerDto> {
  const def = registered(module, kind);
  return db.transaction(async (tx) => {
    const { live } = await bindingOf(tx, def);
    if (!live) throw new ApiError("invalid_state", "This change has no rules to remove.");
    const { version, changed } = await writeDraft(tx, ctx, def, { rules: [], otherwise: null });
    if (changed) await recordActivity(tx, ctx, { action: "binding.delete", target: bindingTarget(def), before: { spec: live.spec }, after: { version } });
    return answer(tx, ctx, def);
  });
}

/** The open change, locked; 409 when none. */
async function openChange(tx: InTx, def: TriggerDef): Promise<BindingRow> {
  const { open } = await bindingOf(tx, def, true);
  if (!open) throw new ApiError("invalid_state", "These rules have no open draft. Edit them first.");
  return open;
}

/** POST /approval-triggers/{module}/{kind}/draft/submit. */
export async function submitBinding(ctx: Ctx, module: string, kind: string): Promise<TriggerDto> {
  const def = registered(module, kind);
  return db.transaction(async (tx) => {
    const d = await openChange(tx, def);
    if (d.status !== "draft") throw new ApiError("invalid_state", "These rules wait for approval already.");
    await assertMaker(tx, ctx, d);
    await tx.update(approvalBindingVersions).set({ status: "in_review", submittedBy: ctx.user.id, submittedAt: sql`now()`, updatedAt: sql`now()` }).where(eq(approvalBindingVersions.id, d.id));
    await recordActivity(tx, ctx, { action: "binding.submit", target: bindingTarget(def), after: { version: d.version } });
    return answer(tx, ctx, def);
  });
}

/** POST /approval-triggers/{module}/{kind}/draft/discard: its maker drops the draft; the live binding stays. */
export async function discardBinding(ctx: Ctx, module: string, kind: string): Promise<TriggerDto> {
  const def = registered(module, kind);
  return db.transaction(async (tx) => {
    const d = await openChange(tx, def);
    if (d.status !== "draft") throw new ApiError("invalid_state", "These rules wait for approval. Send them back to discard them.");
    await assertMaker(tx, ctx, d);
    await tx.delete(approvalBindingVersions).where(eq(approvalBindingVersions.id, d.id));
    await recordActivity(tx, ctx, { action: "binding.discard", target: bindingTarget(def), before: { version: d.version } });
    return answer(tx, ctx, def);
  });
}

/**
 * POST /approval-triggers/{module}/{kind}/review/approve|reject: another workflow manager publishes the change (it
 * becomes the live binding, or removes it; checked against the library again) or sends it back with a reason.
 */
export async function reviewBinding(actor: Ctx, module: string, kind: string, b: ReviewVersionBody, how: "approve" | "reject", source: MutationSource = "request"): Promise<TriggerDto> {
  const def = registered(module, kind);
  return db.transaction(async (tx) => {
    if (how === "approve") await xactLock(tx, "spaceAdmins");
    const d = await openChange(tx, def);
    const spec = d.spec as BindingSpec;
    const library = how === "approve" ? await lockBindingWorkflows(tx, spec) : [];
    const [cur] = how === "approve" ? await tx.select().from(approvalBindings).where(and(eq(approvalBindings.module, module), eq(approvalBindings.kind, kind))).for("update") : [];
    const ctx = how === "approve" ? await currentMutationActor(tx, actor, "workflow.manage", source) : actor;
    const { blocked, overrideOnly } = reviewRule(ctx, d as VersionRow, canEdit(ctx), RULES_EDITORS, "change");
    if (blocked) throw new ApiError(reviewCode(ctx, d as VersionRow), blocked);
    const comment = b.comment?.trim() || null;
    if (overrideOnly && (!b.override || !comment)) throw new ApiError("self_approval", "You made this change. A Superadmin publishes their own only by override, with a reason.");
    if (how === "reject") {
      if (!comment) throw new ApiError("bad_request", "Say why it goes back.");
      await tx.update(approvalBindingVersions).set({ status: "draft", reviewComment: comment, decidedBy: ctx.user.id, decidedAt: sql`now()`, updatedAt: sql`now()` }).where(eq(approvalBindingVersions.id, d.id));
      await recordActivity(tx, ctx, { action: "binding.reject", target: bindingTarget(def), after: { version: d.version, comment } });
      return answer(tx, ctx, def);
    }
    await checkSpec(tx, def, spec, library);
    if (isRemoval(spec)) await tx.delete(approvalBindings).where(and(eq(approvalBindings.module, module), eq(approvalBindings.kind, kind)));
    else {
      await tx.insert(approvalBindings).values({ module, kind, spec, updatedBy: ctx.user.id })
        .onConflictDoUpdate({ target: [approvalBindings.module, approvalBindings.kind], set: { spec, updatedBy: ctx.user.id, updatedAt: sql`now()` } });
    }
    await tx.update(approvalBindingVersions).set({ status: "retired", updatedAt: sql`now()` }).where(and(ofTrigger(def), eq(approvalBindingVersions.status, "published")));
    await tx.update(approvalBindingVersions).set({
      status: "published", decidedBy: ctx.user.id, decidedAt: sql`now()`, reviewComment: overrideOnly ? null : comment, overrideReason: overrideOnly ? comment : null, updatedAt: sql`now()`,
    }).where(eq(approvalBindingVersions.id, d.id));
    await recordActivity(tx, ctx, {
      action: "binding.publish", target: bindingTarget(def), before: cur ? { spec: cur.spec } : undefined,
      after: { version: d.version, spec: isRemoval(spec) ? null : spec, ...(overrideOnly ? { override: comment } : comment ? { comment } : {}) },
    });
    return answer(tx, ctx, def);
  });
}
