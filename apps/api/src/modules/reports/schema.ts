import { sql } from "drizzle-orm";
import { boolean, check, customType, foreignKey, index, integer, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import type { DataValue } from "@starterkit/shared/data-fields";
import type { ReportSpec } from "@starterkit/shared/report-spec";
import { spaces } from "../spaces/schema";
import { users } from "../users/schema";
import type { DatasetBoundary } from "./registry";

/** Bun serializes JSONB parameters. Older report rows contain Drizzle's extra layer of JSON text.
 * Every report JSONB column contains a structured object or an array, so the two encodings are unambiguous.
 */
const jsonb = customType<{ data: unknown; driverData: unknown }>({
  dataType: () => "jsonb",
  toDriver: value => value,
  fromDriver: value => typeof value === "string" ? JSON.parse(value) as unknown : value,
});

const spaceId = () => uuid("space_id").notNull().references(() => spaces.id, { onDelete: "cascade" });
const time = (name: string) => timestamp(name, { withTimezone: true });

/** The explicit provisioner owns the singleton binding. Runtime services only read it. */
export const reportStorageBinding = pgTable("report_storage_binding", {
  singleton: boolean("singleton").primaryKey().default(true),
  volumeId: uuid("volume_id").notNull(),
}, t => [check("report_storage_singleton", sql`${t.singleton} is true`)]);

export const reportTemplates = pgTable("report_templates", {
  id: uuid("id").primaryKey(), spaceId: spaceId(), name: text("name").notNull(), datasetKey: text("dataset_key").notNull(),
  datasetVersion: integer("dataset_version").notNull(), archived: boolean("archived").notNull().default(false),
  nextVersion: integer("next_version").notNull().default(2), createdAt: time("created_at").notNull().defaultNow(),
}, t => [unique().on(t.spaceId, t.id), index("report_templates_space_name").on(t.spaceId, sql`lower(${t.name})`, t.id)]);

export const reportVersions = pgTable("report_versions", {
  id: uuid("id").primaryKey(), spaceId: spaceId(), templateId: uuid("template_id").notNull(), version: integer("version").notNull(),
  revision: integer("revision").notNull().default(1), status: text("status").$type<"draft" | "active" | "retired">().notNull().default("draft"),
  spec: jsonb("spec").$type<ReportSpec>().notNull(), specHash: text("spec_hash").notNull(),
  maker: uuid("maker").references(() => users.id, { onDelete: "set null" }), activatedAt: time("activated_at"),
}, t => [
  foreignKey({ columns: [t.spaceId, t.templateId], foreignColumns: [reportTemplates.spaceId, reportTemplates.id] }).onDelete("cascade"),
  unique().on(t.spaceId, t.id), unique().on(t.spaceId, t.templateId, t.version),
  check("report_versions_status", sql`${t.status} in ('draft','active','retired')`),
  check("report_versions_numbers", sql`${t.revision} > 0 and ${t.version} > 0`),
  uniqueIndex("report_versions_one_draft").on(t.templateId).where(sql`${t.status} = 'draft'`),
  uniqueIndex("report_versions_one_active").on(t.templateId).where(sql`${t.status} = 'active'`),
]);

export const reportFiles = pgTable("report_files", {
  id: uuid("id").primaryKey(), spaceId: spaceId(), requesterId: uuid("requester_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  versionId: uuid("version_id"), versionSnapshot: jsonb("version_snapshot").$type<{ id: string; templateId: string; version: number; revision: number; spec: ReportSpec; specHash: string }>().notNull(),
  datasetKey: text("dataset_key").notNull(), datasetVersion: integer("dataset_version").notNull(), boundary: jsonb("boundary").$type<DatasetBoundary>(),
  policyVersion: integer("policy_version").notNull(), policyContext: jsonb("policy_context").$type<Record<string, unknown>>().notNull(),
  masking: text("masking").$type<"masked" | "full">().notNull(), parameters: jsonb("parameters").$type<Record<string, DataValue>>().notNull(),
  parametersEnc: text("parameters_enc"),
  sample: boolean("sample").notNull().default(false), state: text("state").$type<"queued" | "running" | "ready" | "failed" | "expired">().notNull().default("queued"),
  idempotencyKey: text("idempotency_key").notNull(), attempt: uuid("attempt"), heartbeatAt: time("heartbeat_at"),
  scanned: integer("scanned").notNull().default(0), detailRows: integer("detail_rows").notNull().default(0), bytes: integer("bytes").notNull().default(0),
  checksum: text("checksum"), relativePath: text("relative_path"), error: text("error"), createdAt: time("created_at").defaultNow().notNull(),
  expiresAt: time("expires_at").notNull(),
}, t => [
  foreignKey({ columns: [t.spaceId, t.versionId], foreignColumns: [reportVersions.spaceId, reportVersions.id] }),
  unique().on(t.spaceId, t.id), unique().on(t.spaceId, t.requesterId, t.idempotencyKey),
  index("report_files_expiry").on(t.spaceId, t.expiresAt),
  check("report_files_state", sql`${t.state} in ('queued','running','ready','failed','expired')`),
  check("report_files_masking", sql`${t.masking} in ('masked','full')`),
]);

export const reportWorkRows = pgTable("report_work_rows", {
  spaceId: spaceId(), fileId: uuid("file_id").notNull(), attempt: uuid("attempt").notNull(), ordinal: integer("ordinal").notNull(),
  renderOrdinal: integer("render_ordinal"), sourceId: text("source_id").notNull(), values: jsonb("values").$type<DataValue[]>().notNull(), groupKey: text("group_key").array().notNull(),
}, t => [
  foreignKey({ columns: [t.spaceId, t.fileId], foreignColumns: [reportFiles.spaceId, reportFiles.id] }).onDelete("cascade"),
  primaryKey({ columns: [t.spaceId, t.fileId, t.attempt, t.ordinal] }), unique().on(t.spaceId, t.fileId, t.attempt, t.sourceId),
  index("report_work_rows_render_rank").on(t.spaceId, t.fileId, t.attempt, t.renderOrdinal),
]);

export const reportDestinations = pgTable("report_destinations", {
  id: uuid("id").primaryKey(), spaceId: spaceId(), name: text("name").notNull(), host: text("host").notNull(), port: integer("port").notNull(),
  directory: text("directory").notNull(), username: text("username").notNull(), fingerprint: text("fingerprint").notNull(),
  secretEnc: text("secret_enc"), revision: integer("revision").notNull().default(1), deleted: boolean("deleted").notNull().default(false),
}, t => [unique().on(t.spaceId, t.id), index("report_destinations_space_name").on(t.spaceId,t.name,t.id)]);

export type Endpoint = Pick<typeof reportDestinations.$inferSelect, "name" | "host" | "port" | "directory" | "fingerprint"> & { accountBinding: string; revision?: number };
export const reportSends = pgTable("report_sends", {
  id: uuid("id").primaryKey(), spaceId: spaceId(), fileId: uuid("file_id").notNull(), destinationId: uuid("destination_id").notNull(),
  actorId: uuid("actor_id").notNull().references(() => users.id, { onDelete: "cascade" }), actorName: text("actor_name").notNull(),
  endpoint: jsonb("endpoint").$type<Endpoint>().notNull(), filename: text("filename").notNull(), checksum: text("checksum").notNull(),
  fileAttempt: uuid("file_attempt").notNull(), bytes: integer("bytes").notNull(), idempotencyKey: text("idempotency_key").notNull(),
  state: text("state").$type<"queued" | "sending" | "failed" | "sent" | "unknown">().notNull().default("queued"),
  attempts: integer("attempts").notNull().default(0), attempt: uuid("attempt"), leaseUntil: time("lease_until"), dueAt: time("due_at"),
  phase: text("phase").$type<"upload" | "publish" | "ack">().notNull().default("upload"), detail: text("detail"),
  checkedAt: time("checked_at"), checkId: uuid("check_id"), createdAt: time("created_at").defaultNow().notNull(),
}, t => [
  foreignKey({ columns: [t.spaceId, t.fileId], foreignColumns: [reportFiles.spaceId, reportFiles.id] }).onDelete("cascade"),
  foreignKey({ columns: [t.spaceId, t.destinationId], foreignColumns: [reportDestinations.spaceId, reportDestinations.id] }),
  unique().on(t.spaceId,t.actorId,t.idempotencyKey), index("report_sends_space_created").on(t.spaceId,t.createdAt,t.id),
  check("report_sends_state",sql`${t.state} in ('queued','sending','sent','failed','unknown')`),
]);

export const reportConfigurations = pgTable("report_configurations", {
  id: uuid("id").primaryKey(), spaceId: spaceId(),
  ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  templateId: uuid("template_id").notNull(), name: text("name").notNull(),
  masking: text("masking").$type<"masked" | "full">().notNull(),
  parametersEnc: text("parameters_enc").notNull(), createdAt: time("created_at").notNull().defaultNow(),
}, t => [
  foreignKey({ columns: [t.spaceId, t.templateId], foreignColumns: [reportTemplates.spaceId, reportTemplates.id] }).onDelete("cascade"),
  index("report_configurations_owner_name").on(t.spaceId, t.ownerId, sql`lower(${t.name})`, t.id),
  check("report_configurations_masking", sql`${t.masking} in ('masked','full')`),
]);
