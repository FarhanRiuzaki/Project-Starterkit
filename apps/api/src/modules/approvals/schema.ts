import { sql } from "drizzle-orm";
import { boolean, check, index, integer, pgTable, primaryKey, smallint, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { jsonb } from "../../kernel/columns";
import { notificationEvents } from "../notifications/schema";
import { users } from "../users/schema";
import { spaces } from "../spaces/schema";

// The approval workflow engine (DEC-052, from the product fork): the library of workflows (named chains of levels,
// versioned, maker-checker; global), each registered trigger's binding (which workflow a module's change takes), the
// requests they route and every decision on them. A request (and its decisions) of a space-scoped trigger carries its
// space: row level security space_or_global(space_id) shows it only in that space's scope, a global one (space_id
// null) everywhere (drizzle/0015_approvals_space_rls.sql).

/** What every maker-checker version row holds (workflows here, connectors in integrations). */
const versionColumns = {
  version: integer("version").notNull(),
  status: text("status").notNull().default("draft"),
  spec: jsonb("spec").notNull(),
  makerId: uuid("maker_id"),
  submittedBy: uuid("submitted_by"),
  submittedAt: timestamp("submitted_at", { withTimezone: true }),
  decidedBy: uuid("decided_by"),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  reviewComment: text("review_comment"),
  /** A Superadmin published their own version by override, with this reason (DEC-052). */
  overrideReason: text("override_reason"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
};

/** A workflow: `name` follows its published version (its draft's until one is published), unique ignoring case. */
export const workflows = pgTable("workflows", {
  id: uuid("id").primaryKey(),
  name: text("name").notNull(),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("workflows_name").on(sql`lower(${t.name})`)]);

/**
 * One version of a workflow: `spec` = ChainSpec (name and levels). draft → in_review → published (the one before
 * retired); a workflow.manage holder edits, another one publishes. One open and one published per workflow.
 */
export const workflowVersions = pgTable("workflow_versions", {
  id: uuid("id").primaryKey(),
  workflowId: uuid("workflow_id").notNull().references(() => workflows.id, { onDelete: "cascade" }),
  ...versionColumns,
}, (t) => [
  uniqueIndex("workflow_versions_one_open").on(t.workflowId).where(sql`${t.status} in ('draft', 'in_review')`),
  uniqueIndex("workflow_versions_one_published").on(t.workflowId).where(sql`${t.status} = 'published'`),
  uniqueIndex("workflow_versions_version").on(t.workflowId, t.version),
  check("workflow_versions_status_check", sql`${t.status} in ('draft', 'in_review', 'published', 'retired')`),
]);

/**
 * A registered trigger's live binding (`module`, `kind`): `spec` = BindingSpec (rules on the trigger's fields → a
 * workflow, then `otherwise`). No row = the change needs no approval. Written only by publishing a reviewed change
 * (approval_binding_versions); `updated_by` = who published it.
 */
export const approvalBindings = pgTable("approval_bindings", {
  module: text("module").notNull(),
  kind: text("kind").notNull(),
  spec: jsonb("spec").notNull(),
  updatedBy: uuid("updated_by"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ name: "approval_bindings_pkey", columns: [t.module, t.kind] })]);

/**
 * A reviewed change of a trigger's binding (maker-checker, like a workflow version): `spec` = BindingSpec, or
 * REMOVAL (no rule, no otherwise: the binding goes). draft → in_review → published (applied to approval_bindings, the
 * one before retired); until published the live binding stays as it was. One open and one published per trigger.
 */
export const approvalBindingVersions = pgTable("approval_binding_versions", {
  id: uuid("id").primaryKey(),
  module: text("module").notNull(),
  kind: text("kind").notNull(),
  ...versionColumns,
}, (t) => [
  uniqueIndex("approval_binding_versions_one_open").on(t.module, t.kind).where(sql`${t.status} in ('draft', 'in_review')`),
  uniqueIndex("approval_binding_versions_one_published").on(t.module, t.kind).where(sql`${t.status} = 'published'`),
  uniqueIndex("approval_binding_versions_version").on(t.module, t.kind, t.version),
  check("approval_binding_versions_status_check", sql`${t.status} in ('draft', 'in_review', 'published', 'retired')`),
]);

/**
 * A change someone asked for and the chain that decides it. `subject_id`, `label`, `href` = what it changes, as its
 * module names it; `context` = the values the binding's rules were checked on (snapshot, also what the module's
 * callback reads); `chain` = the levels of the workflow version it took (snapshot: a later workflow or binding change
 * never moves it); `current_level` = the level waiting (0-based). One pending request per subject of a module.
 */
export const approvalRequests = pgTable("approval_requests", {
  id: uuid("id").primaryKey(),
  /** The space of a space-scoped trigger's request; null = a global request. */
  spaceId: uuid("space_id").references(() => spaces.id),
  module: text("module").notNull(),
  kind: text("kind").notNull(),
  subjectId: text("subject_id").notNull(),
  label: text("label").notNull(),
  href: text("href"),
  note: text("note").notNull().default(""),
  context: jsonb("context").notNull().default(sql`'{}'::jsonb`),
  status: text("status").notNull().default("pending"),
  requestedBy: uuid("requested_by"),
  requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
  decidedBy: uuid("decided_by"),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  decisionNote: text("decision_note"),
  workflowId: uuid("workflow_id"),
  workflowVersionId: uuid("workflow_version_id"),
  workflowName: text("workflow_name").notNull(),
  ruleName: text("rule_name").notNull(),
  chain: jsonb("chain").notNull(),
  currentLevel: smallint("current_level").notNull().default(0),
}, (t) => [
  uniqueIndex("approval_requests_one_pending").on(t.module, t.subjectId).where(sql`${t.status} = 'pending'`),
  index("approval_requests_inbox").on(t.status, t.requestedAt, t.id),
  index("approval_requests_subject").on(t.module, t.subjectId, t.requestedAt),
  check("approval_requests_status_check", sql`${t.status} in ('pending', 'approved', 'rejected', 'cancelled')`),
]);

/**
 * One decision on a request: an approval counts for one group of its level (`group_index`); a reject ends the request;
 * an override (a Superadmin, with a reason) approves what is left. One decision per person per request (SoD floor).
 */
export const approvalDecisions = pgTable("approval_decisions", {
  id: uuid("id").primaryKey(),
  requestId: uuid("request_id").notNull().references(() => approvalRequests.id, { onDelete: "cascade" }),
  /** The request's space (null for a global request), for the same row level security. */
  spaceId: uuid("space_id"),
  level: smallint("level").notNull(),
  groupIndex: smallint("group_index"),
  userId: uuid("user_id").notNull(),
  decision: text("decision").notNull(),
  note: text("note"),
  override: boolean("override").notNull().default(false),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("approval_decisions_one_per_person").on(t.requestId, t.userId),
  index("approval_decisions_request").on(t.requestId, t.level),
  check("approval_decisions_decision_check", sql`${t.decision} in ('approve', 'reject')`),
]);

/** The approval level and intended recipient of each immutable action-required event. */
export const approvalRecipientNotifications = pgTable("approval_recipient_notifications", {
  requestId: uuid("request_id").notNull().references(() => approvalRequests.id, { onDelete: "restrict" }),
  spaceId: uuid("space_id").references(() => spaces.id, { onDelete: "restrict" }),
  level: smallint("level").notNull(),
  recipientId: uuid("recipient_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  eventId: uuid("event_id").notNull().references(() => notificationEvents.id, { onDelete: "restrict" }),
}, t => [primaryKey({ columns: [t.requestId, t.level, t.recipientId] }), uniqueIndex("approval_recipient_event").on(t.eventId)]);
