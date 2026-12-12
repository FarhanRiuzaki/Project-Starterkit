import { sql } from "drizzle-orm";
import { boolean, check, foreignKey, index, integer, pgTable, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import type { MappingSpec, ExecutionDto } from "@starterkit/shared/contracts/mappings";
import { jsonb } from "../../kernel/columns";
import type { VersionStatus } from "../../kernel/versions";
import type { CallOrigin } from "../integrations";
import { connectorSpaceBindings } from "../integrations/schema";
import { spaces } from "../spaces/schema";

const space = () =>
  uuid("space_id")
    .notNull()
    .references(() => spaces.id, { onDelete: "cascade" });
const time = (k: string) => timestamp(k, { withTimezone: true });
export const mappings = pgTable(
  "mappings",
  {
    id: uuid("id").primaryKey(),
    spaceId: space(),
    name: text("name").notNull(),
    archived: boolean("archived").notNull().default(false),
    createdAt: time("created_at").notNull().defaultNow(),
    nextVersion: integer("next_version").notNull().default(2),
  },
  (t) => [unique().on(t.spaceId, t.id), index("mappings_space_name").on(t.spaceId, t.name, t.id)],
);

export const mappingVersions = pgTable(
  "mapping_versions",
  {
    id: uuid("id").primaryKey(),
    spaceId: space(),
    mappingId: uuid("mapping_id").notNull(),
    bindingId: uuid("binding_id").notNull(),
    version: integer("version").notNull(),
    revision: integer("revision").notNull().default(1),
    status: text("status").$type<VersionStatus>().notNull().default("draft"),
    spec: jsonb("spec").$type<MappingSpec>().notNull(),
    specHash: text("spec_hash").notNull(),
    makerId: uuid("maker_id").notNull(),
    submittedBy: uuid("submitted_by"),
    submittedAt: time("submitted_at"),
    reviewSubject: text("review_subject"),
    decidedBy: uuid("decided_by"),
    decidedAt: time("decided_at"),
    reviewComment: text("review_comment"),
    overrideReason: text("override_reason"),
  },
  (t) => [
    foreignKey({ columns: [t.spaceId, t.mappingId], foreignColumns: [mappings.spaceId, mappings.id] }).onDelete("cascade"),
    foreignKey({ columns: [t.spaceId, t.bindingId], foreignColumns: [connectorSpaceBindings.spaceId, connectorSpaceBindings.id] }).onDelete(
      "restrict",
    ),
    unique().on(t.spaceId, t.mappingId, t.id),
    unique().on(t.mappingId, t.version),
    uniqueIndex("mapping_versions_open")
      .on(t.mappingId)
      .where(sql`${t.status} in ('draft','in_review')`),
    uniqueIndex("mapping_versions_published")
      .on(t.mappingId)
      .where(sql`${t.status} = 'published'`),
    check("mapping_versions_status", sql`${t.status} in ('draft','in_review','published','retired')`),
  ],
);

export const mappingExecutions = pgTable(
  "mapping_executions",
  {
    id: uuid("id").primaryKey(),
    spaceId: space(),
    mappingId: uuid("mapping_id").notNull(),
    versionId: uuid("version_id").notNull(),
    actorId: uuid("actor_id").notNull(),
    subjectId: text("subject_id").notNull(),
    environment: text("environment").$type<"dev" | "prod">().notNull(),
    test: boolean("test").notNull(),
    origin: jsonb("origin").$type<CallOrigin>().notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    inputHash: text("input_hash").notNull(),
    status: text("status").$type<ExecutionDto["status"]>().notNull().default("queued"),
    operationCallId: uuid("operation_call_id").notNull(),
    attemptId: uuid("attempt_id"),
    checkAfter: time("check_after").notNull().defaultNow(),
    createdAt: time("created_at").notNull().defaultNow(),
    finishedAt: time("finished_at"),
  },
  (t) => [
    foreignKey({
      columns: [t.spaceId, t.mappingId, t.versionId],
      foreignColumns: [mappingVersions.spaceId, mappingVersions.mappingId, mappingVersions.id],
    }),
    unique().on(t.mappingId, t.actorId, t.idempotencyKey),
    unique().on(t.operationCallId),
    index("mapping_executions_pending_checks")
      .on(t.spaceId, t.checkAfter, t.id)
      .where(sql`${t.status} in ('queued','running')`),
    index("mapping_executions_space_created").on(t.spaceId, t.mappingId, t.createdAt, t.id),
    check("mapping_executions_status", sql`${t.status} in ('queued','running','succeeded','failed','unknown')`),
    check("mapping_executions_env", sql`${t.environment} in ('dev','prod')`),
  ],
);
