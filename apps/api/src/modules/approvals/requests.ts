// The runtime of the approval workflow engine (DEC-052, from the product fork). A module asks inside its own
// transaction (requestApproval): its trigger's binding picks a workflow by the first rule whose condition holds on the
// context the module gives, else `otherwise`; none (unbound, or no rule and no otherwise) = no approval needed. The
// request takes the workflow's latest published version, snapshotted with its names; its levels pass in order, a
// level when every group in it has its approvals from people eligible now (the one who asked and anyone who decided
// this request already never count: one decision per person per request). One reject ends it; the one who asked may
// cancel while it waits; a Superadmin approves what is left only by override, with a reason, and never their own
// request. The trigger's callbacks do the change (or drop the hold) in the decision's transaction.
import type { Context } from "@starterkit/shared/conditions";
import type { ApproveBody, DecisionDto, OverrideBody, RejectBody, RequestViewDto } from "@starterkit/shared/contracts/approvals";
import type { BindingSpec, ChainSpec } from "@starterkit/shared/contracts/workflows";
import { isSuperadmin, type PermissionName } from "@starterkit/shared/permissions";
import { type Group, groupNeeds, type Level, levelLabel, needText, type RequestStatus, roleLabel } from "@starterkit/shared/workflows";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, type InTx } from "../../kernel/db";
import { ApiError, isUniqueViolation, notFound } from "../../kernel/errors";
import { xactLock } from "../../kernel/locks";
import { recordActivity } from "../audit";
import { currentMutationActor, requireMutationSession, rolesOf, type Ctx, type MutationSource } from "../auth";
import { memberships, withSpace } from "../spaces";
import { users } from "../users";
import { belongsToSpace, holdsPermission, namedInGroup } from "./eligibility";
import { enqueueApprovalRecipients, signalApprovalRecipients } from "./recipient-jobs";
import { type ApprovalSubject, triggerOf } from "./registry";
import { approvalBindings, approvalDecisions, approvalRequests, workflows, workflowVersions } from "./schema";
import { pick } from "./rules";
import { userNames } from "./versions";

type Person = { id: string; name: string | null };
export type RequestRow = typeof approvalRequests.$inferSelect;
type DecisionRow = typeof approvalDecisions.$inferSelect;

/** Who a request's groups may count: holders of its trigger's view permission (global), or members of its space. */
export type Audience = { perm: PermissionName } | { spaceId: string };
/** The audience of `rq` (null when its module is no longer installed). */
const audienceOf = (rq: Pick<RequestRow, "module" | "kind" | "spaceId">): Audience | null => {
  const def = triggerOf(rq.module, rq.kind);
  if (!def) return null;
  if (def.scope === "space") return rq.spaceId ? { spaceId: rq.spaceId } : null;
  return rq.spaceId ? null : { perm: def.viewPerm };
};

/**
 * The active people a group names now (its users, holders of its global roles, and in a space's request the members
 * holding the space roles it names, `space:<role>`) who belong to `a`, before anyone is left out.
 */
async function namedBy(tx: InTx, g: Group, a: Audience): Promise<Person[]> {
  const space = sql`${"spaceId" in a ? a.spaceId : null}::uuid`;
  const belongs = "perm" in a ? holdsPermission(a.perm) : belongsToSpace(space);
  return tx.select({ id: users.id, name: users.name }).from(users)
    .where(and(eq(users.isActive, true), belongs, namedInGroup(sql`${g}::jsonb`, space)))
    .orderBy(sql`lower(${users.name})`, users.id);
}

/**
 * Who a group may count, read once per distinct group and permission for one answer (the inbox reads hundreds of
 * requests whose chains share a few groups): call it with `exclude` (the asker, who decided already).
 */
export type Approvers = (g: Group, exclude: ReadonlySet<string>, a: Audience) => Promise<Person[]>;
export function approverLookup(tx: InTx): Approvers {
  const memo = new Map<string, Promise<Person[]>>();
  return async (g, exclude, a) => {
    const key = JSON.stringify([[...g.roles].sort(), [...g.users].sort(), a]);
    let p = memo.get(key);
    if (!p) memo.set(key, (p = namedBy(tx, g, a)));
    return (await p).filter((x) => !exclude.has(x.id));
  };
}

/**
 * The active people a group names now, minus `exclude`, who belong to `a` (hold the trigger's view permission, or are
 * members of the request's space): nobody approves what they can't open.
 */
export const approversOf = (tx: InTx, g: Group, exclude: ReadonlySet<string>, a: Audience): Promise<Person[]> => approverLookup(tx)(g, exclude, a);

/** A group in words: "Approver, Checker in the space, Budi". */
const groupText = (g: Group, names: ReadonlyMap<string, string | null>) => [...g.roles.map(roleLabel), ...g.users.map((u) => names.get(u) ?? "a removed user")].join(", ");

/** A workflow's live version: id, name and chain; null when it has none or is archived. */
async function liveVersion(tx: InTx, workflowId: string): Promise<{ workflowId: string; versionId: string; spec: ChainSpec } | null> {
  const [v] = await tx.select({ id: workflowVersions.id, spec: workflowVersions.spec }).from(workflowVersions)
    .innerJoin(workflows, eq(workflows.id, workflowVersions.workflowId))
    .where(and(eq(workflowVersions.workflowId, workflowId), eq(workflowVersions.status, "published"), isNull(workflows.archivedAt)));
  return v ? { workflowId, versionId: v.id, spec: v.spec as ChainSpec } : null;
}

/**
 * Asks for approval of a change (the owning module calls it inside its transaction, before it makes the change):
 * null = the trigger's binding asks none for `context` (the module goes on and makes it); else the new request's id
 * (the module holds the change; its trigger's onApproved makes it). 409 when the subject already waits for a decision,
 * when the workflow picked has no live version, or when a level could never pass (nobody besides the one who asks).
 * A space-scoped trigger asks with its `spaceId`, inside that space's transaction (withSpace); a global one without.
 */
export async function requestApproval(tx: InTx, ctx: Ctx, r: { module: string; kind: string; spaceId?: string; subjectId: string; label: string; href: string | null; note?: string; context: Context }): Promise<{ id: string } | null> {
  const def = triggerOf(r.module, r.kind);
  if (!def) throw new Error(`approval trigger ${r.module}.${r.kind} is not registered`);
  if (def.scope === "space" && !r.spaceId) throw new Error(`approval trigger ${r.module}.${r.kind} is space-scoped: ask with its spaceId`);
  if (def.scope !== "space" && r.spaceId) throw new Error(`approval trigger ${r.module}.${r.kind} is global: ask without a spaceId`);
  const audience: Audience = r.spaceId ? { spaceId: r.spaceId } : { perm: def.viewPerm! };
  // Workflow publication, binding publication and construction of a pending snapshot gate before their shared rows.
  await xactLock(tx, "spaceAdmins");
  const [b] = await tx.select({ spec: approvalBindings.spec }).from(approvalBindings).where(and(eq(approvalBindings.module, r.module), eq(approvalBindings.kind, r.kind))).for("share");
  const picked = b ? pick(b.spec as BindingSpec, r.context) : null;
  if (!picked) return null;
  const live = await liveVersion(tx, picked.workflowId);
  if (!live) throw new ApiError("invalid_state", `${def.label} needs approval, but the workflow its rule “${picked.rule}” picks has no live version. Ask a workflow manager to fix the binding.`);
  const me = new Set([ctx.user.id]);
  const look = approverLookup(tx);
  for (const [i, level] of live.spec.levels.entries()) {
    for (const g of level.groups) {
      if (groupNeeds(g.need, (await look(g, me, audience)).length, 0).short) {
        throw new ApiError("invalid_state", `${levelLabel(level, i)} of the “${live.spec.name}” workflow has nobody else who can approve it. Ask a workflow manager to fix it.`);
      }
    }
  }
  const id = Bun.randomUUIDv7();
  try {
    await tx.insert(approvalRequests).values({
      id, spaceId: r.spaceId ?? null, module: r.module, kind: r.kind, subjectId: r.subjectId, label: r.label, href: r.href, note: r.note ?? "", context: r.context,
      requestedBy: ctx.user.id, workflowId: live.workflowId, workflowVersionId: live.versionId, workflowName: live.spec.name, ruleName: picked.rule, chain: live.spec.levels,
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new ApiError("invalid_state", "A change of this item already waits for a decision.");
    throw e;
  }
  await recordActivity(tx, ctx, { action: "approval.request", target: target({ id, label: r.label }), after: { trigger: `${r.module}.${r.kind}`, workflow: live.spec.name, rule: picked.rule } });
  await enqueueApprovalRecipients(tx, { requestId: id, spaceId: r.spaceId });
  return { id };
}

/** The pending request of each subject of `module` among `subjectIds` (for a module's own rows). */
export async function pendingRequests(tx: InTx, module: string, subjectIds: readonly string[]): Promise<Map<string, string>> {
  if (!subjectIds.length) return new Map();
  const rows = await tx.select({ id: approvalRequests.id, subjectId: approvalRequests.subjectId }).from(approvalRequests)
    .where(and(eq(approvalRequests.module, module), inArray(approvalRequests.subjectId, [...subjectIds]), eq(approvalRequests.status, "pending")));
  return new Map(rows.map((r) => [r.subjectId, r.id]));
}

/**
 * The subject `subjectId` of `module` went (deleted): its waiting request, if any, is cancelled with `reason` and an
 * activity entry, in the caller's transaction; the trigger's onDropped doesn't run (nothing is left to undo).
 */
export async function cancelPending(tx: InTx, ctx: Ctx, module: string, subjectId: string, reason: string): Promise<void> {
  const [rq] = await tx.select().from(approvalRequests)
    .where(and(eq(approvalRequests.module, module), eq(approvalRequests.subjectId, subjectId), eq(approvalRequests.status, "pending"))).for("update");
  if (!rq) return;
  await close(tx, ctx, rq, "cancelled", reason);
  await recordActivity(tx, ctx, { action: "approval.cancel", target: target(rq), after: { level: rq.currentLevel + 1, reason } });
}

/** Where each group of level `level` stands, from the decisions so far and who is eligible now. */
async function levelState(look: Approvers, rq: RequestRow, decisions: DecisionRow[], level: number) {
  const lv = (rq.chain as Level[])[level];
  const audience = audienceOf(rq);
  if (!lv) return [];
  const decided = new Set([...(rq.requestedBy ? [rq.requestedBy] : []), ...decisions.map((d) => d.userId)]);
  return Promise.all(lv.groups.map(async (g, gi) => {
    const approvals = decisions.filter((d) => d.level === level && d.groupIndex === gi && d.decision === "approve" && !d.override);
    const approvers = audience ? await look(g, decided, audience) : [];
    const { left, short } = groupNeeds(g.need, approvers.length, approvals.length);
    return { g, gi, approvals, approvers, left, short };
  }));
}

/** Why the caller can't decide `rq` now, or null. `names` holds the names of the users its chain names (else read). */
async function blockedFor(tx: InTx, ctx: Ctx, rq: RequestRow, decisions: DecisionRow[], look = approverLookup(tx), names?: ReadonlyMap<string, string | null>): Promise<string | null> {
  if (rq.status !== "pending") return `This request is ${rq.status}.`;
  if (!triggerOf(rq.module, rq.kind)) return "The module that asked for this change is no longer installed. Its asker can cancel it.";
  if (rq.requestedBy === ctx.user.id) return "You asked for this. Someone else in the chain decides it.";
  if (decisions.some((d) => d.userId === ctx.user.id)) return "You decided this request already. Each person decides one level.";
  const state = await levelState(look, rq, decisions, rq.currentLevel);
  if (state.some((s) => s.left > 0 && s.approvers.some((p) => p.id === ctx.user.id))) return null;
  const chain = rq.chain as Level[];
  const n = names ?? await userNames(tx, chainUsers(rq));
  const waiting = state.filter((s) => s.left > 0).map((s) => `${needText(s.g.need)} ${groupText(s.g, n)}`).join(" and ");
  return `${levelLabel(chain[rq.currentLevel] ?? { name: "" }, rq.currentLevel)} waits for ${waiting || "the people it names"}.`;
}

const chainUsers = (rq: RequestRow) => (rq.chain as Level[]).flatMap((l) => l.groups.flatMap((g) => g.users));

/**
 * Whether the caller may decide each of `rqs` now (the inbox's "Waiting for me"): request id → why not (null = they
 * may). In a bounded number of queries whatever the number of requests: their decisions in one, who a group counts
 * once per distinct group (approverLookup), the names the reasons quote in one.
 */
export async function decidable(tx: InTx, ctx: Ctx, rqs: RequestRow[]): Promise<Map<string, string | null>> {
  if (!rqs.length) return new Map();
  const all = await tx.select().from(approvalDecisions).where(inArray(approvalDecisions.requestId, rqs.map((r) => r.id)));
  const of = Map.groupBy(all, (d) => d.requestId);
  const look = approverLookup(tx);
  const names = await userNames(tx, rqs.flatMap(chainUsers));
  const out = new Map<string, string | null>();
  for (const rq of rqs) out.set(rq.id, await blockedFor(tx, ctx, rq, of.get(rq.id) ?? [], look, names));
  return out;
}

/** The spaces the caller may open (their roles in each): the scope of every read and decision of requests. */
export type Spaces = ReadonlyMap<string, readonly string[]>;
/**
 * Runs `fn` in a transaction scoped to the caller's spaces (withSpace): a global request is seen in any, a space's
 * only in its space's scope (row level security, space_or_global).
 */
export async function inScope<T>(ctx: Ctx, fn: (tx: InTx, spaces: Spaces) => Promise<T>): Promise<T> {
  const spaces = await memberships(db, ctx.user);
  return withSpace({ spaceIds: [...spaces.keys()], userId: ctx.user.id }, (tx) => fn(tx, spaces));
}

/**
 * Whether the caller may see `rq`: a global request when they asked for it or hold its trigger's view permission; a
 * space's when they are a member of that space (a Superadmin: all).
 */
export const canSee = (ctx: Ctx, rq: Pick<RequestRow, "module" | "kind" | "requestedBy" | "spaceId">, spaces: Spaces) => {
  if (isSuperadmin(ctx.user.roles)) return true;
  if (rq.spaceId) return spaces.has(rq.spaceId);
  const perm = triggerOf(rq.module, rq.kind)?.viewPerm;
  return rq.requestedBy === ctx.user.id || (!!perm && ctx.perms.has(perm));
};

/** GET /approval-requests/{id}: the request, its chain level by level, who decided, what the caller may do. Another's they can't see is 404. */
export function requestView(ctx: Ctx, id: string): Promise<RequestViewDto> {
  return inScope(ctx, async (tx, spaces) => {
    const [rq] = await tx.select().from(approvalRequests).where(eq(approvalRequests.id, id));
    if (!rq || !canSee(ctx, rq, spaces)) throw notFound("request");
    return viewOf(tx, ctx, rq);
  });
}

async function viewOf(tx: InTx, ctx: Ctx, rq: RequestRow): Promise<RequestViewDto> {
  const decisions = await tx.select().from(approvalDecisions).where(eq(approvalDecisions.requestId, rq.id)).orderBy(approvalDecisions.at);
  const chain = rq.chain as Level[];
  const names = await userNames(tx, [...decisions.map((d) => d.userId), rq.requestedBy]);
  const person = (pid: string | null): Person | null => (pid ? { id: pid, name: names.get(pid) ?? null } : null);
  const rejected = decisions.find((d) => d.decision === "reject");
  const override = decisions.find((d) => d.override);
  const def = triggerOf(rq.module, rq.kind);
  const look = approverLookup(tx);
  const levels = await Promise.all(chain.map(async (lv, i) => {
    const state = await levelState(look, rq, decisions, i);
    const st = rejected?.level === i ? "rejected" as const
      : rq.status === "approved" || i < rq.currentLevel ? "done" as const
        : i === rq.currentLevel && rq.status === "pending" ? "waiting" as const : "next" as const;
    return {
      name: lv.name, state: st,
      groups: state.map((s) => ({
        need: s.g.need.kind === "count" ? { kind: "count" as const, n: s.g.need.n } : { kind: s.g.need.kind },
        approvals: s.approvals.map((d) => ({ user: person(d.userId)!, at: d.at.toISOString(), note: d.note })),
        left: st === "done" ? 0 : s.left, approvers: s.approvers, short: st !== "done" && s.short,
      })),
    };
  }));
  const pending = rq.status === "pending";
  const context = Object.entries(rq.context as Context).filter(([, v]) => v !== null && v !== undefined && v !== "")
    .map(([k, v]) => ({ label: def?.fields.find((f) => f.key === k)?.label ?? k, value: String(v) }));
  return {
    id: rq.id, module: rq.module, kind: rq.kind, trigger: def?.label ?? `${rq.module}.${rq.kind}`, subject: { id: rq.subjectId, label: rq.label, href: rq.href },
    status: rq.status as RequestStatus, note: rq.note, ruleName: rq.ruleName, workflowName: rq.workflowName,
    requester: person(rq.requestedBy), requestedAt: rq.requestedAt.toISOString(), currentLevel: rq.currentLevel, context, levels,
    rejection: rejected ? { user: person(rejected.userId)!, at: rejected.at.toISOString(), note: rejected.note, level: rejected.level } : null,
    override: override ? { user: person(override.userId)!, at: override.at.toISOString(), reason: override.note ?? "" } : null,
    cancelled: rq.status === "cancelled" && rq.decidedAt ? { at: rq.decidedAt.toISOString() } : null,
    blocked: await blockedFor(tx, ctx, rq, decisions, look),
    canOverride: pending && !!def && isSuperadmin(ctx.user.roles) && rq.requestedBy !== ctx.user.id && !decisions.some((d) => d.userId === ctx.user.id),
    canCancel: pending && rq.requestedBy === ctx.user.id,
  };
}

/** Serialize the decision against access changes, then recheck its exact session after the request row wait. */
function decide(actor: Ctx, id: string, source: MutationSource, fn: (tx: InTx, ctx: Ctx, rq: RequestRow, decisions: DecisionRow[]) => Promise<DecisionDto>, requireRoles?: (roles: readonly string[]) => void) {
  return db.transaction(async outer => {
    await xactLock(outer, "spaceAdmins");
    const [user] = await outer.select({ id: users.id, roles: rolesOf(users.id) }).from(users).where(and(eq(users.id, actor.user.id), eq(users.isActive, true)));
    if (!user) throw new ApiError("unauthenticated");
    try { requireRoles?.(user.roles); }
    catch (error) {
      // A denied role must still report an ended request session before revealing the role error.
      // Permitted actors keep their session check after the request-row wait below.
      if (source === "request") await requireMutationSession(outer, user.id, actor.sid);
      throw error;
    }
    const spaces = await memberships(outer, user);
    return withSpace({ spaceIds: [...spaces.keys()], userId: user.id }, async tx => {
      const [rq] = await tx.select().from(approvalRequests).where(eq(approvalRequests.id, id)).for("update");
      const ctx = await currentMutationActor(tx, actor, null, source);
      requireRoles?.(ctx.user.roles);
      if (!rq || !canSee(ctx, rq, spaces)) throw notFound("request");
      const decisions = await tx.select().from(approvalDecisions).where(eq(approvalDecisions.requestId, id));
      return fn(tx, ctx, rq, decisions);
    }, outer);
  });
}
const target = (rq: { id: string; label: string }) => ({ type: "approval_request", id: rq.id, label: rq.label });
const subjectOf = (rq: RequestRow): ApprovalSubject => ({ id: rq.id, subjectId: rq.subjectId, label: rq.label, note: rq.note, context: rq.context as Context, requestedBy: rq.requestedBy });
const insertDecision = (tx: InTx, rq: RequestRow, d: { level: number; groupIndex: number | null; userId: string; decision: "approve" | "reject"; note?: string | null; override?: boolean }) =>
  tx.insert(approvalDecisions).values({ id: Bun.randomUUIDv7(), requestId: rq.id, spaceId: rq.spaceId, level: d.level, groupIndex: d.groupIndex, userId: d.userId, decision: d.decision, note: d.note ?? null, override: d.override ?? false });
const refusal = (ctx: Ctx, rq: RequestRow) => (rq.requestedBy === ctx.user.id ? "self_approval" : rq.status !== "pending" ? "invalid_state" : "forbidden");
const close = async (tx: InTx, ctx: Ctx, rq: RequestRow, status: RequestStatus, note: string | null) => {
  await signalApprovalRecipients(tx, rq.id);
  await tx.update(approvalRequests).set({ status, decidedBy: ctx.user.id, decidedAt: sql`now()`, decisionNote: note }).where(eq(approvalRequests.id, rq.id));
};

/** The last level passed (or an override): the trigger makes the change now, as the decider; the request is approved. */
async function finish(tx: InTx, ctx: Ctx, rq: RequestRow, note: string | null): Promise<Record<string, unknown>> {
  const def = triggerOf(rq.module, rq.kind);
  if (!def) throw new ApiError("invalid_state", "The module that asked for this change is no longer installed. Its asker can cancel it.");
  const done = (await def.onApproved(tx, ctx, subjectOf(rq))) ?? {};
  await close(tx, ctx, rq, "approved", note);
  return done;
}

/** POST /approval-requests/{id}/approve: an approval for the first group of the current level the caller is eligible for. */
export function approveRequest(actor: Ctx, id: string, b: ApproveBody, source: MutationSource = "request"): Promise<DecisionDto> {
  return decide(actor, id, source, async (tx, ctx, rq, decisions) => {
    const look = approverLookup(tx);
    const why = await blockedFor(tx, ctx, rq, decisions, look);
    if (why) throw new ApiError(refusal(ctx, rq), why);
    const state = await levelState(look, rq, decisions, rq.currentLevel);
    const slot = state.find((s) => s.left > 0 && s.approvers.some((p) => p.id === ctx.user.id))!;
    await insertDecision(tx, rq, { level: rq.currentLevel, groupIndex: slot.gi, userId: ctx.user.id, decision: "approve", note: b.note });
    const levelDone = state.every((s) => (s === slot ? s.left - 1 : s.left) <= 0);
    const last = levelDone && rq.currentLevel + 1 >= (rq.chain as Level[]).length;
    let after: Record<string, unknown> = { level: rq.currentLevel + 1, of: (rq.chain as Level[]).length, ...(b.note ? { note: b.note } : {}) };
    if (last) after = { ...after, final: true, ...(await finish(tx, ctx, rq, b.note ?? null)) };
    else if (levelDone) await tx.update(approvalRequests).set({ currentLevel: rq.currentLevel + 1 }).where(eq(approvalRequests.id, rq.id));
    if (!last) {
      await signalApprovalRecipients(tx, rq.id);
      await enqueueApprovalRecipients(tx, { requestId: rq.id, spaceId: rq.spaceId ?? undefined });
    }
    await recordActivity(tx, ctx, { action: "approval.approve", target: target(rq), after });
    return { status: last ? "approved" : "pending" };
  });
}

/** POST /approval-requests/{id}/reject: someone eligible at the current level ends it, with why; the module drops its hold. */
export function rejectRequest(actor: Ctx, id: string, b: RejectBody, source: MutationSource = "request"): Promise<DecisionDto> {
  return decide(actor, id, source, async (tx, ctx, rq, decisions) => {
    const why = await blockedFor(tx, ctx, rq, decisions);
    if (why) throw new ApiError(refusal(ctx, rq), why);
    await insertDecision(tx, rq, { level: rq.currentLevel, groupIndex: null, userId: ctx.user.id, decision: "reject", note: b.note });
    await triggerOf(rq.module, rq.kind)?.onDropped?.(tx, ctx, subjectOf(rq), "rejected");
    await close(tx, ctx, rq, "rejected", b.note);
    await recordActivity(tx, ctx, { action: "approval.reject", target: target(rq), after: { level: rq.currentLevel + 1, note: b.note } });
    return { status: "rejected" };
  });
}

/** POST /approval-requests/{id}/override: a Superadmin approves what is left, with a reason; never their own request. */
export function overrideRequest(actor: Ctx, id: string, b: OverrideBody): Promise<DecisionDto> {
  return decide(actor, id, "request", async (tx, ctx, rq, decisions) => {
    if (rq.status !== "pending") throw new ApiError("invalid_state", `This request is ${rq.status}.`);
    if (rq.requestedBy === ctx.user.id) throw new ApiError("self_approval", "You asked for this. A Superadmin can't override their own request.");
    if (decisions.some((d) => d.userId === ctx.user.id)) throw new ApiError("invalid_state", "You decided this request already.");
    await insertDecision(tx, rq, { level: rq.currentLevel, groupIndex: null, userId: ctx.user.id, decision: "approve", note: b.reason, override: true });
    const done = await finish(tx, ctx, rq, b.reason);
    await recordActivity(tx, ctx, { action: "approval.override", target: target(rq), after: { level: rq.currentLevel + 1, reason: b.reason, ...done } });
    return { status: "approved" };
  }, roles => {
    if (!isSuperadmin(roles)) throw new ApiError("forbidden", "Only a Superadmin overrides an approval chain.");
  });
}

/** POST /approval-requests/{id}/cancel: the one who asked withdraws it while it waits; the module drops its hold. */
export function cancelRequest(actor: Ctx, id: string): Promise<DecisionDto> {
  return decide(actor, id, "request", async (tx, ctx, rq) => {
    if (rq.status !== "pending") throw new ApiError("invalid_state", `This request is ${rq.status}.`);
    if (rq.requestedBy !== ctx.user.id) throw new ApiError("forbidden", "Only whoever asked cancels a request.");
    await triggerOf(rq.module, rq.kind)?.onDropped?.(tx, ctx, subjectOf(rq), "cancelled");
    await close(tx, ctx, rq, "cancelled", null);
    await recordActivity(tx, ctx, { action: "approval.cancel", target: target(rq), after: { level: rq.currentLevel + 1 } });
    return { status: "cancelled" };
  });
}
