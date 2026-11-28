import { z } from "zod";
import { APPROVAL_SORTS } from "../paging";
import { NOTE_MAX, OVERRIDE_REASON_MAX, REQUEST_STATUSES, TRIGGER_KEY } from "../workflows";
import { ListQuery, sortParam } from "./common";
import { filterSelection } from "./filter-selection";
import { Person } from "./workflows";

// Approval requests (DEC-052, from the product fork): a module's change that its trigger's binding routed to a workflow,
// the chain it took (a snapshot) and every decision on it.

export { APPROVAL_SORTS };

/**
 * GET /api/approvals: the requests the caller may see (of triggers whose permission they hold, or that they asked
 * for), oldest first unless `sort` says otherwise. `q` = the subject's label; `status`, `trigger` (`module.kind`):
 * one or several; `mine=1`: only what the caller may decide now (of the 500 oldest waiting ones; with more the page
 * says `totalCapped`).
 */
export const ApprovalListQuery = ListQuery.extend({
  sort: sortParam(APPROVAL_SORTS),
  status: filterSelection(z.enum(REQUEST_STATUSES)).optional(),
  trigger: filterSelection(z.string().regex(TRIGGER_KEY)).optional(),
  mine: z.literal("1").optional(),
});
export type ApprovalListQuery = z.infer<typeof ApprovalListQuery>;

const Subject = z.object({ id: z.string(), label: z.string(), href: z.string().nullable() });
/**
 * One request: its trigger (`module`, `kind`, `trigger` its label), its subject as the module named it, where it
 * stands (`level` waiting, `at` of `of`), the workflow and rule that routed it, who asked and when, and why the caller
 * can't decide it now (`blocked`; null = they can).
 */
export const ApprovalRowDto = z.object({
  id: z.string(), module: z.string(), kind: z.string(), trigger: z.string(), subject: Subject, status: z.enum(REQUEST_STATUSES),
  level: z.object({ at: z.number().int(), of: z.number().int() }), workflowName: z.string(), ruleName: z.string(),
  requester: Person.nullable(), requestedAt: z.string(), decidedAt: z.string().nullable(), blocked: z.string().nullable(),
});
export type ApprovalRowDto = z.infer<typeof ApprovalRowDto>;

const NeedDto = z.object({ kind: z.enum(["any", "all", "count"]), n: z.number().int().optional() });
/**
 * GET /api/approval-requests/{id}: the request and where it stands: its chain level by level, each group's approvals
 * and who may still approve it, who decided; `blocked` = why the caller can't decide it now (null = they can);
 * `canOverride` = a Superadmin may approve what is left with a reason; `canCancel` = the one who asked, while it waits.
 * `context` = the values the binding's rules were checked on, labelled by the trigger's fields.
 */
export const RequestViewDto = z.object({
  id: z.string(), module: z.string(), kind: z.string(), trigger: z.string(), subject: Subject, status: z.enum(REQUEST_STATUSES),
  note: z.string(), ruleName: z.string(), workflowName: z.string(), requester: Person.nullable(), requestedAt: z.string(), currentLevel: z.number().int(),
  context: z.array(z.object({ label: z.string(), value: z.string() })),
  levels: z.array(z.object({
    name: z.string(), state: z.enum(["done", "waiting", "next", "rejected"]),
    groups: z.array(z.object({ need: NeedDto, approvals: z.array(z.object({ user: Person, at: z.string(), note: z.string().nullable() })), left: z.number().int(), approvers: z.array(Person), short: z.boolean() })),
  })),
  rejection: z.object({ user: Person, at: z.string(), note: z.string().nullable(), level: z.number().int() }).nullable(),
  override: z.object({ user: Person, at: z.string(), reason: z.string() }).nullable(),
  cancelled: z.object({ at: z.string() }).nullable(),
  blocked: z.string().nullable(), canOverride: z.boolean(), canCancel: z.boolean(),
});
export type RequestViewDto = z.infer<typeof RequestViewDto>;
/** POST …/approval-requests/{id}/approve: an optional note. */
export const ApproveBody = z.strictObject({ note: z.string().trim().max(NOTE_MAX).optional() });
export type ApproveBody = z.infer<typeof ApproveBody>;
/** POST …/approval-requests/{id}/reject: why (required). */
export const RejectBody = z.strictObject({ note: z.string().trim().min(1, "Say why it is rejected.").max(NOTE_MAX) });
export type RejectBody = z.infer<typeof RejectBody>;
/** POST …/approval-requests/{id}/override: a Superadmin approves what is left, with the reason (DEC-052). */
export const OverrideBody = z.strictObject({ reason: z.string().trim().min(1, "Give the reason for the override.").max(OVERRIDE_REASON_MAX) });
export type OverrideBody = z.infer<typeof OverrideBody>;
/** A decision's answer: where the request stands now. */
export const DecisionDto = z.object({ status: z.enum(REQUEST_STATUSES) });
export type DecisionDto = z.infer<typeof DecisionDto>;
