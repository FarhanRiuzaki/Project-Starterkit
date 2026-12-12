import { sql } from "drizzle-orm";
import type { Environment } from "@starterkit/shared/integrations";
import { spaces } from "../spaces/schema";
import { bigint, boolean, unique, check, date, index, integer, pgTable, primaryKey, smallint, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { jsonb } from "../../kernel/columns";

// Open API connectors (DEC-053, from the product fork): global (no space), so no row level security. A connector's
// reviewed versions hold its environments' settings and its operations; its secrets per environment live apart,
// encrypted, never in a version or an answer.

/** A connector: `name` follows its published version (its draft's until one is published), unique. */
export const connectors = pgTable("connectors", {
  id: uuid("id").primaryKey(),
  name: text("name").notNull(),
  /** Turned off in an emergency, with a reason: calls stop (not sent). */
  disabledAt: timestamp("disabled_at", { withTimezone: true }),
  disabledReason: text("disabled_reason"),
  disabledBy: uuid("disabled_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("connectors_name").on(sql`lower(${t.name})`)]);

/** One version of a connector: `spec` = ConnectorSpec. draft → in_review → published (the one before retired). */
export const connectorVersions = pgTable("connector_versions", {
  id: uuid("id").primaryKey(),
  connectorId: uuid("connector_id").notNull().references(() => connectors.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  status: text("status").notNull().default("draft"),
  spec: jsonb("spec").notNull(),
  makerId: uuid("maker_id"),
  submittedBy: uuid("submitted_by"),
  submittedAt: timestamp("submitted_at", { withTimezone: true }),
  decidedBy: uuid("decided_by"),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  reviewComment: text("review_comment"),
  overrideReason: text("override_reason"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("connector_versions_one_open").on(t.connectorId).where(sql`${t.status} in ('draft', 'in_review')`),
  uniqueIndex("connector_versions_one_published").on(t.connectorId).where(sql`${t.status} = 'published'`),
  uniqueIndex("connector_versions_version").on(t.connectorId, t.version),
  check("connector_versions_status_check", sql`status in ('draft', 'in_review', 'published', 'retired')`),
]);

/** Reviewed global connectors may be used only for these operations and environments in this space. */
export const connectorSpaceBindings = pgTable("connector_space_bindings", {
  id: uuid("id").primaryKey(),
  spaceId: uuid("space_id").notNull().references(() => spaces.id, { onDelete: "cascade" }),
  connectorId: uuid("connector_id").notNull().references(() => connectors.id, { onDelete: "restrict" }),
  operationKeys: jsonb("operation_keys").$type<string[]>().notNull(),
  environments: jsonb("environments").$type<Environment[]>().notNull(),
  enabled: boolean("enabled").notNull().default(true),
  createdBy: uuid("created_by").notNull(),
}, t => [unique().on(t.spaceId, t.connectorId), unique().on(t.spaceId, t.id)]);

/** The AAD (kernel/crypto.ts) of each encrypted column: the row it belongs to, so a value copied to another row fails to decrypt. */
export const secretsAad = (connectorId: string, env: string) => `connector:${connectorId}:${env}:secrets`;
export const tokenAad = (connectorId: string, env: string) => `connector:${connectorId}:${env}:token`;
export const callAad = (callId: string, spaceId?: string | null) => spaceId ? `connector_call:${spaceId}:${callId}` : `connector_call:${callId}`;
export const secretChangeAad = (connectorId: string, env: string) => `connector:${connectorId}:${env}:secret_change`;

/** An environment's secrets: `secret_enc` = encryptSecret(JSON { clientId?, clientSecret?, publicKey?, caBundle? }). */
export const connectorSecrets = pgTable("connector_secrets", {
  connectorId: uuid("connector_id").notNull().references(() => connectors.id, { onDelete: "cascade" }),
  environment: text("environment").notNull(),
  secretEnc: text("secret_enc").notNull(),
  updatedBy: uuid("updated_by"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ name: "connector_secrets_pkey", columns: [t.connectorId, t.environment] })]);

/**
 * A production credentials change waiting for review (one per connector and environment; only production takes
 * one, development changes at once): `secret_enc` = encryptSecret(JSON of the values given, AAD secretChangeAad),
 * `replaced` their names. Another integration.manage holder applies it (a Superadmin their own only by override).
 */
export const connectorSecretChanges = pgTable("connector_secret_changes", {
  connectorId: uuid("connector_id").notNull().references(() => connectors.id, { onDelete: "cascade" }),
  environment: text("environment").notNull(),
  secretEnc: text("secret_enc").notNull(),
  replaced: jsonb("replaced").notNull(),
  makerId: uuid("maker_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ name: "connector_secret_changes_pkey", columns: [t.connectorId, t.environment] })]);

/**
 * The provider's access token per environment (encrypted), until `expires_at`, for the settings in `fingerprint`;
 * none yet (null) while the first one is asked. `refreshing_until` = a caller is asking the provider for one now
 * (single flight, transport.ts accessToken): the others wait for it, outside any transaction, until then.
 */
export const connectorTokens = pgTable("connector_tokens", {
  connectorId: uuid("connector_id").notNull().references(() => connectors.id, { onDelete: "cascade" }),
  environment: text("environment").notNull(),
  tokenEnc: text("token_enc"),
  /** sha256 of the address, Host and client ID the token was asked with: another one asks again. */
  fingerprint: text("fingerprint").notNull().default(""),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  /** When the token was stored: a forced new one (token check) takes none stored before it asked. */
  refreshedAt: timestamp("refreshed_at", { withTimezone: true }),
  refreshingUntil: timestamp("refreshing_until", { withTimezone: true }),
}, (t) => [primaryKey({ name: "connector_tokens_pkey", columns: [t.connectorId, t.environment] })]);

/** The last X-EXTERNAL-ID number given per connector and day (the app time zone); never given twice. */
export const connectorExternalIds = pgTable("connector_external_ids", {
  connectorId: uuid("connector_id").notNull().references(() => connectors.id, { onDelete: "cascade" }),
  day: date("day").notNull(),
  n: bigint("n", { mode: "number" }).notNull(),
}, (t) => [primaryKey({ name: "connector_external_ids_pkey", columns: [t.connectorId, t.day] })]);

/**
 * The call log (DEC-053): one row per outbound call the transport made or tried (a
 * token request has no `operation_key`). Generic: the caller names where it came from (`origin` = { module, kind,
 * refId, label, href }) and on whose behalf (`actor_id`, null = the system; `on_behalf_of`). `request_masked` /
 * `response_masked` = the connector's masking; `full_enc` = encryptSecret(JSON of the full call: headers as sent, plain
 * and sealed body, the answer's headers, raw and decrypted), never a secret, a private key or a whole token; cleared
 * after CALL_LOG_FULL_RETENTION_DAYS, the row deleted after CALL_LOG_RETENTION_DAYS. Mapping calls keep immutable space provenance.
 */
export const connectorCalls = pgTable("connector_calls", {
  // Retention can enumerate the originating space until the evidence is purged.
  spaceId: uuid("space_id").references(() => spaces.id, { onDelete: "restrict" }),
  mappingId: uuid("mapping_id"),
  mappingVersionId: uuid("mapping_version_id"),
  executionId: uuid("execution_id"),
  id: uuid("id").primaryKey(),
  /** No foreign key: the log outlives its connector (a connector that goes keeps its calls, with this id and name). */
  connectorId: uuid("connector_id").notNull(),
  /** The connector's name when the call was made. */
  connectorName: text("connector_name").notNull(),
  connectorVersion: integer("connector_version"),
  environment: text("environment").notNull(),
  operationKey: text("operation_key"),
  method: text("method").notNull(),
  host: text("host").notNull(),
  path: text("path").notNull(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
  durationMs: integer("duration_ms").notNull(),
  attempt: smallint("attempt").notNull().default(1),
  outcome: text("outcome").notNull(),
  httpStatus: smallint("http_status"),
  code: text("code"),
  message: text("message"),
  externalId: text("external_id"),
  requestMasked: jsonb("request_masked"),
  responseMasked: jsonb("response_masked"),
  fullEnc: text("full_enc"),
  origin: jsonb("origin").notNull(),
  actorId: uuid("actor_id"),
  onBehalfOf: uuid("on_behalf_of"),
}, (t) => [
  check("connector_calls_scope_complete", sql`num_nonnulls(${t.spaceId}, ${t.mappingId}, ${t.mappingVersionId}, ${t.executionId}) in (0,4)`),
  index("connector_calls_space_started").on(t.spaceId, t.startedAt),
  index("connector_calls_started").on(t.startedAt.desc(), t.id),
  index("connector_calls_connector").on(t.connectorId, t.startedAt),
  // the janitor's clearing of full calls past CALL_LOG_FULL_RETENTION_DAYS (purgeCalls): only the rows still holding one
  index("connector_calls_full_purge").on(t.startedAt).where(sql`${t.fullEnc} is not null`),
  check("connector_calls_outcome_check", sql`${t.outcome} in ('ok', 'rejected', 'timeout', 'not_sent')`),
]);

/** Transport failures in a row per connector and environment; 5 open the circuit until `open_until` (calls not sent). */
export const connectorCircuits = pgTable("connector_circuits", {
  connectorId: uuid("connector_id").notNull().references(() => connectors.id, { onDelete: "cascade" }),
  environment: text("environment").notNull(),
  failures: integer("failures").notNull().default(0),
  openUntil: timestamp("open_until", { withTimezone: true }),
}, (t) => [primaryKey({ name: "connector_circuits_pkey", columns: [t.connectorId, t.environment] })]);
