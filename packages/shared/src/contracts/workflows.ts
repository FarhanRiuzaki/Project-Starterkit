import { z } from "zod";
import { CLAUSES_MAX, FIELD_KEY, OPS } from "../conditions";
import { WORKFLOW_SORTS } from "../paging";
import { ROLE_KEY } from "../spaces";
import { GROUPS_MAX, LEVELS_MAX, NAME_MAX, NOTE_MAX, PEOPLE_MAX, RULES_MAX } from "../workflows";
import { ListQuery, sortParam } from "./common";

// Approval workflows (DEC-052, from the product fork): the global library of named chains of levels (versioned,
// maker-checker), and each trigger's binding (which workflow a module's change takes, by rules on the fields the
// trigger describes). The requests they route are in contracts/approvals.ts.

export { WORKFLOW_SORTS };

const Need = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("any") }),
  z.strictObject({ kind: z.literal("all") }),
  z.strictObject({ kind: z.literal("count"), n: z.number().int().min(2).max(PEOPLE_MAX) }),
]);
const DraftGroup = z.strictObject({
  roles: z.array(z.union([z.string().min(1).max(40), z.string().max(46).regex(new RegExp("^space:" + ROLE_KEY.source.slice(1)))])).max(PEOPLE_MAX),
  users: z.array(z.uuid()).max(PEOPLE_MAX),
  need: Need,
});
const Group = DraftGroup.refine((g) => g.roles.length + g.users.length > 0, "Pick who approves.");
const levelOf = <G extends z.ZodType>(g: G) => z.strictObject({ name: z.string().trim().max(NAME_MAX), groups: z.array(g).min(1).max(GROUPS_MAX) });
/** A workflow: its name and its levels, in order. What is sent for approval and published. */
export const ChainSpec = z.strictObject({ name: z.string().trim().min(1, "Name it.").max(NAME_MAX), levels: z.array(levelOf(Group)).min(1).max(LEVELS_MAX) });
export type ChainSpec = z.infer<typeof ChainSpec>;
/**
 * A draft as it is being written (autosave): the same shape, but the name may be empty and a group may name nobody
 * yet, so nothing typed is lost. Sending it for approval checks it against `ChainSpec`.
 */
export const DraftChainSpec = z.strictObject({ name: z.string().trim().max(NAME_MAX), levels: z.array(levelOf(DraftGroup)).min(1).max(LEVELS_MAX) });
export type DraftChainSpec = z.infer<typeof DraftChainSpec>;

export const Person = z.object({ id: z.string(), name: z.string().nullable() });
export type Person = z.infer<typeof Person>;
export const VERSION_STATUSES = ["draft", "in_review", "published", "retired"] as const;
/** What every maker-checker version answers (workflows, connectors): who made, sent and decided it. */
export const versionFields = {
  id: z.string(), version: z.number().int(), status: z.enum(VERSION_STATUSES),
  maker: Person.nullable(), submittedBy: Person.nullable(), submittedAt: z.string().nullable(), decidedBy: Person.nullable(), decidedAt: z.string().nullable(),
  reviewComment: z.string().nullable(), overrideReason: z.string().nullable(), updatedAt: z.string(),
};
/** `canEdit` the caller edits it; `reviewBlocked` why they can't decide the version in review (null = they can); `overrideOnly` a Superadmin's own version, only by override with a reason. */
export const reviewFields = { canEdit: z.boolean(), reviewBlocked: z.string().nullable(), overrideOnly: z.boolean() };
export const OpenVersionDto = z.object({ version: z.number().int(), status: z.enum(["draft", "in_review"]), updatedAt: z.string() });
export const LiveVersionDto = z.object({ version: z.number().int(), decidedAt: z.string().nullable() });

export const ChainVersionDto = z.object({ ...versionFields, spec: DraftChainSpec });
export type ChainVersionDto = z.infer<typeof ChainVersionDto>;
/** GET /workflows: a workflow, its live and open versions, its levels' names and how many triggers bind it. */
export const WorkflowRowDto = z.object({
  id: z.string(), name: z.string(), levels: z.number().int(), levelNames: z.array(z.string()), archived: z.boolean(),
  published: LiveVersionDto.nullable(), open: OpenVersionDto.nullable(), bindings: z.number().int(), updatedAt: z.string(),
});
export type WorkflowRowDto = z.infer<typeof WorkflowRowDto>;
/**
 * GET /workflows/{id}: its published and open versions; `roles` the role names a group may pick (global roles, then the space roles as `space:<role>`); `people` the names of
 * the users the versions name; `usedBy` the triggers whose binding picks it, with the rules that do ("Otherwise" for
 * the binding's fallback).
 */
export const WorkflowDetailDto = z.object({
  id: z.string(), name: z.string(), archived: z.boolean(), published: ChainVersionDto.nullable(), open: ChainVersionDto.nullable(),
  roles: z.array(z.string()), people: z.array(Person),
  usedBy: z.array(z.object({ module: z.string(), kind: z.string(), label: z.string(), rules: z.array(z.string()) })),
  ...reviewFields,
});
export type WorkflowDetailDto = z.infer<typeof WorkflowDetailDto>;
/** GET /workflows: `q` = name. */
export const WorkflowListQuery = ListQuery.extend({ sort: sortParam(WORKFLOW_SORTS) });
export type WorkflowListQuery = z.infer<typeof WorkflowListQuery>;
/** POST /workflows: a new workflow with its first draft. */
export const CreateWorkflowBody = z.strictObject({ spec: DraftChainSpec });
export type CreateWorkflowBody = z.infer<typeof CreateWorkflowBody>;
/** PATCH /workflows/{id}/draft: the draft (autosave), complete or not. */
export const SaveChainBody = z.strictObject({ spec: DraftChainSpec });
export type SaveChainBody = z.infer<typeof SaveChainBody>;
/** POST …/review/approve|reject of a maker-checker version: a comment (required to reject, and as the reason of an override). */
export const ReviewVersionBody = z.strictObject({ comment: z.string().trim().max(NOTE_MAX).optional(), override: z.boolean().optional() });
export type ReviewVersionBody = z.infer<typeof ReviewVersionBody>;

// ---- triggers and their bindings ----
/** One clause of a rule: a field of the trigger's catalog, a comparison, a value or several. */
const Clause = z.strictObject({
  field: z.string().regex(FIELD_KEY),
  op: z.enum(OPS),
  value: z.union([z.string().max(64), z.array(z.string().max(64)).min(1).max(50)]).optional(),
});
const group = <T extends z.ZodType>(item: T) => z.union([z.strictObject({ all: z.array(item).min(1).max(CLAUSES_MAX) }), z.strictObject({ any: z.array(item).min(1).max(CLAUSES_MAX) })]);
const count = (c: unknown): number => (c && typeof c === "object" && ("all" in c || "any" in c) ? ((c as { all?: unknown[]; any?: unknown[] }).all ?? (c as { any: unknown[] }).any).reduce<number>((n, x) => n + count(x), 0) : 1);
/** A rule's condition: a group of clauses and at most one more level of groups. */
export const Condition = group(z.union([Clause, group(Clause)])).refine((c) => count(c) <= CLAUSES_MAX, `A rule checks at most ${CLAUSES_MAX} things.`);
export type ConditionBody = z.infer<typeof Condition>;
/**
 * A trigger's binding: the rules, checked in order (the first whose condition holds picks its workflow), then
 * `otherwise` (null = the change needs no approval when no rule holds). A request takes the latest published version.
 */
const BindingShape = z.strictObject({
  rules: z.array(z.strictObject({ name: z.string().trim().min(1, "Name the rule.").max(NAME_MAX), when: Condition, workflowId: z.uuid() })).max(RULES_MAX),
  otherwise: z.uuid().nullable(),
});
export const BindingSpec = BindingShape.refine((b) => b.rules.length > 0 || b.otherwise !== null, "Pick a workflow for at least one rule or for every other change.");
export type BindingSpec = z.infer<typeof BindingSpec>;
/** A reviewed change of a binding: its spec, or no rule and no otherwise (the binding goes: the change needs no approval). */
export const BindingVersionDto = z.object({
  ...versionFields, spec: BindingShape,
  /** The workflows its rules pick, by name. */
  workflows: z.array(z.object({ id: z.string(), name: z.string(), live: z.boolean(), archived: z.boolean() })),
});
export type BindingVersionDto = z.infer<typeof BindingVersionDto>;
const CatalogFieldDto = z.object({ key: z.string(), label: z.string(), kind: z.enum(["number", "money", "text", "date", "list"]), options: z.array(z.string()).optional() });
/**
 * A trigger a module registered (a change that may need approval): its label and description, the fields a rule may
 * test, its live binding (null = unbound: the change needs no approval) with the names of the workflows it picks, and
 * its reviewed change being written or waiting for approval (`open`; the live binding stays until it is published).
 */
export const TriggerDto = z.object({
  /** `space`: a space's change; its requests carry the space and count only that space's members. */
  module: z.string(), kind: z.string(), scope: z.enum(["global", "space"]), label: z.string(), description: z.string(), fields: z.array(CatalogFieldDto),
  binding: z.object({
    spec: BindingSpec, updatedBy: Person.nullable(), updatedAt: z.string(),
    workflows: z.array(z.object({ id: z.string(), name: z.string(), live: z.boolean(), archived: z.boolean() })),
  }).nullable(),
  open: BindingVersionDto.nullable(),
  ...reviewFields,
});
export type TriggerDto = z.infer<typeof TriggerDto>;
/** GET /approval-triggers: every registered trigger, module then label order (fixed in code, a handful per module). */
export const TriggerListDto = z.object({ items: z.array(TriggerDto) });
export type TriggerListDto = z.infer<typeof TriggerListDto>;
/** PUT /approval-triggers/{module}/{kind}: the binding's draft (sent for approval, then published by another workflow manager). */
export const SaveBindingBody = z.strictObject({ spec: BindingSpec });
export type SaveBindingBody = z.infer<typeof SaveBindingBody>;
