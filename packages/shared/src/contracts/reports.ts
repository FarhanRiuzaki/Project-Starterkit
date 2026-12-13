import { z } from "zod";
import { DATE_PATTERNS, MAX_COLUMN_DECIMALS, type ColumnFormat } from "@starterkit/ui/lib/column-format";
import { REPORT_DATASET_SORTS, REPORT_FILTERS, REPORT_FORMATS, REPORT_LIMITS, REPORT_TEMPLATE_SORTS } from "../reports";
import { ListQuery, sortParam } from "./common";

const label = z.string().max(160);
const field = z.string().max(128);
const value = z.union([z.string().max(REPORT_LIMITS.resultLength), z.number(), z.boolean(), z.null()]);
const dataset = z.strictObject({ key: field, version: z.int().positive() });
const format = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("text"), case: z.enum(["as_is", "upper", "lower"]) }),
  z.strictObject({ kind: z.literal("number"), decimals: z.int().min(0).max(MAX_COLUMN_DECIMALS), thousands: z.enum([",", ".", "none"]),
    negative: z.enum(["minus", "paren", "trailing"]), prefix: label, suffix: label }),
  z.strictObject({ kind: z.literal("date"), pattern: z.enum(DATE_PATTERNS) }),
]) satisfies z.ZodType<ColumnFormat>;
const content = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("field"), ref: field, fallback: z.string().max(1000) }),
  z.strictObject({ kind: z.literal("formula"), expression: z.string().max(REPORT_LIMITS.expressionLength) }),
  z.strictObject({ kind: z.literal("text"), value: z.string().max(1000) }),
  z.strictObject({ kind: z.literal("rownum") }),
]);
const section = z.string().max(1000);
const headerRow = z.strictObject({ label, value: z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("text"), text: section }),
  z.strictObject({ kind: z.literal("field"), ref: field }),
  z.strictObject({ kind: z.literal("count") }),
  z.strictObject({ kind: z.literal("sum"), ref: field }),
]) });
export type ReportHeaderRow = z.infer<typeof headerRow>;
export const ReportSpecSchema = z.strictObject({
  schemaVersion: z.literal(1), dataset,
  columns: z.array(z.strictObject({ id: field.min(1), header: label, content, format,
    layout: z.strictObject({ align: z.enum(["left", "center", "right"]), width: z.int().min(1).max(REPORT_LIMITS.textWidth),
      fit: z.boolean().optional(), pad: z.enum([" ", "0"]).optional(), headerWidth: z.int().min(1).max(REPORT_LIMITS.textWidth).optional() }),
    highlight: z.strictObject({ when: z.enum(["negative", "not_zero", "empty", "equals"]), value: z.string().max(80).optional(),
      style: z.enum(["red", "bold"]) }).optional(),
    total: z.enum(["none", "sum", "count", "avg", "min", "max"]) })).max(REPORT_LIMITS.columns),
  filters: z.array(z.strictObject({ field, op: z.enum(REPORT_FILTERS), values: z.array(value).max(100) })).max(100),
  groups: z.array(field).max(REPORT_LIMITS.groups),
  sections: z.strictObject({ title: section, header: section, footer: section }),
  headerRows: z.array(headerRow).max(REPORT_LIMITS.headerRows).optional(),
  footerOptions: z.strictObject({ stamp: z.boolean().optional(), pageNumbers: z.boolean().optional() }).optional(),
  sectionVisibility: z.strictObject({
    title: z.boolean(), header: z.boolean(), columnHeaders: z.boolean(), totals: z.boolean(), footer: z.boolean(),
  }).partial().optional(),
  totals: z.strictObject({ subtotals: z.boolean(), grandTotal: z.boolean(), summaryOnly: z.boolean() }),
  output: z.strictObject({ format: z.enum(REPORT_FORMATS), filename: label, masking: z.enum(["masked", "full"]),
    delimiter: z.enum([",", ";", "|", "\t"]), quote: z.enum(["minimal", "always"]), encoding: z.enum(["utf-8", "utf-8-bom"]),
    lineEnding: z.enum(["lf", "crlf"]), textSeparator: z.string().max(8) }),
});
export type ReportSpec = z.infer<typeof ReportSpecSchema>;
const reportRelation = z.object({
  table: field, columns: z.array(field), referencedColumns: z.array(field),
});
export const ReportDatasetDto = dataset.extend({ label, module: field,
  sourceTable: field.nullable(), references: z.array(reportRelation), fields: z.array(z.strictObject({
  key: field, label, type: z.enum(["text", "number", "date", "boolean"]), sensitive: z.boolean(), currencyField: field.optional(),
})) });
export type ReportDatasetDto = z.infer<typeof ReportDatasetDto>;
export const ReportDatasetListQuery = ListQuery.extend({ sort: sortParam(REPORT_DATASET_SORTS) });
export type ReportDatasetListQuery = z.infer<typeof ReportDatasetListQuery>;
export const ReportTemplateListQuery = ListQuery.extend({ sort: sortParam(REPORT_TEMPLATE_SORTS) });
export type ReportTemplateListQuery = z.infer<typeof ReportTemplateListQuery>;
export const ReportTemplateDto = z.object({ id: z.uuid(), spaceId: z.uuid(), name: label, dataset, archived: z.boolean(), createdAt: z.string() });
export type ReportTemplateDto = z.infer<typeof ReportTemplateDto>;
export const ReportVersionSummary = z.object({ id: z.uuid(), templateId: z.uuid(), version: z.int().positive(), revision: z.int().positive(),
  status: z.enum(["draft", "active", "retired"]), specHash: z.string(), maker: z.uuid().nullable(), activatedAt: z.string().nullable() });
export const ReportVersionDto = ReportVersionSummary.extend({ spec: ReportSpecSchema });
export type ReportVersionDto = z.infer<typeof ReportVersionDto>;
export const ReportTemplateDetail = ReportTemplateDto.extend({ versions: z.array(ReportVersionSummary) });
export type ReportTemplateDetail = z.infer<typeof ReportTemplateDetail>;
export const CreateReportTemplateBody = z.strictObject({ name: label.trim(), dataset, initialColumns: z.enum(["empty", "dataset"]).optional() });
export type CreateReportTemplateBody = z.infer<typeof CreateReportTemplateBody>;
export const UpdateReportTemplateBody = z.strictObject({ archived: z.boolean() });
export const ReportRevisionBody = z.strictObject({ revision: z.int().positive() });
export const SaveReportVersionBody = ReportRevisionBody.extend({ spec: ReportSpecSchema, name: label.trim().optional() });
export type SaveReportVersionBody = z.infer<typeof SaveReportVersionBody>;
export const SavedReportVersionDto = z.object({ revision: z.int().positive(), version: ReportVersionDto });

export const ReportParameters = z.record(z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/), value);
export const PreviewReportBody = z.strictObject({ revision: z.int().positive().optional(), spec: ReportSpecSchema.optional(), parameters: ReportParameters.default({}) });
export type PreviewReportBody = z.infer<typeof PreviewReportBody>;
const line = <K extends string>(kind: K) => z.object({
  kind: z.literal(kind), label: z.string(), level: z.int().nonnegative(),
  cells: z.array(z.string()), values: z.array(value),
  marks: z.array(z.enum(["red", "bold"]).nullable()).max(REPORT_LIMITS.columns).optional(),
});
export const ReportLine = z.discriminatedUnion("kind", [
  line("header"), line("group"), line("detail"), line("subtotal"), line("total"), line("footer"),
]);
export type ReportLine = z.infer<typeof ReportLine>;
export const ReportPreviewDto = z.object({
  revision: z.int().positive(), columns: z.array(z.object({ id: field, header: label })),
  rows: z.array(z.object({ cells: z.array(value), masked: z.array(z.boolean()), groupKey: z.array(z.string()) })).max(REPORT_LIMITS.previewRows),
  lines: z.array(ReportLine), scanned: z.int().min(0).max(REPORT_LIMITS.previewScan), sample: z.literal(true),
  masking: z.enum(["masked", "full"]), problems: z.array(z.object({ path: z.string(), message: z.string() })),
});
export type ReportPreviewDto = z.infer<typeof ReportPreviewDto>;

const artifactInput = z.strictObject({ parameters: ReportParameters.default({}), masking: z.enum(["masked", "full"]), idempotencyKey: z.string().trim().min(1).max(128) });
export const GenerateReportBody = artifactInput.extend({ templateId: z.uuid() });
export type GenerateReportBody = z.infer<typeof GenerateReportBody>;
export const SampleReportBody = artifactInput.extend({ revision: z.int().positive() });
export type SampleReportBody = z.infer<typeof SampleReportBody>;
export const ReportFileListQuery = ListQuery.extend({ sort: sortParam(["createdAt", "state"] as const),
  state: z.enum(["queued", "running", "ready", "failed", "expired"]).optional() });
export type ReportFileListQuery = z.infer<typeof ReportFileListQuery>;
export const ReportFileDto = z.object({
  id: z.uuid(), templateId: z.uuid(), versionId: z.uuid(), version: z.int(), revision: z.int(), name: z.string(), filename: z.string(),
  dataset, masking: z.enum(["masked", "full"]), format: z.enum(REPORT_FORMATS), sample: z.boolean(),
  state: z.enum(["queued", "running", "ready", "failed", "expired"]), readConsistency: z.literal("Data read during generation"),
  capturedAt: z.string().nullable(), createdAt: z.string(), expiresAt: z.string(),
  scanned: z.int(), detailRows: z.int(), bytes: z.int(), checksum: z.string().nullable(), error: z.string().nullable(),
});
export type ReportFileDto = z.infer<typeof ReportFileDto>;

const endpoint = z.strictObject({
  name: z.string().trim().min(1).max(160),
  host: z.string().trim().toLowerCase().max(253).regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/),
  port: z.int().min(1).max(65535),
  directory: z.string().max(1024).regex(/^\/(?:[a-zA-Z0-9_. -]+(?:\/[a-zA-Z0-9_. -]+)*)?$/)
    .refine(v => v.split("/").every(part => part !== "." && part !== ".."), "Use an absolute directory without traversal."),
  fingerprint: z.string().regex(/^SHA256:[A-Za-z0-9+/]{43}$/),
});
const username = z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_.@-]+$/);
const credential = z.string().min(1).max(4096);
export const CreateReportDestinationBody = endpoint.extend({ username, password: credential });
export type CreateReportDestinationBody = z.infer<typeof CreateReportDestinationBody>;
export const UpdateReportDestinationBody = endpoint.extend({ username: username.optional(), password: credential.optional(), revision: z.int().positive() });
export type UpdateReportDestinationBody = z.infer<typeof UpdateReportDestinationBody>;
export const ReportDestinationDto = endpoint.extend({ id: z.uuid(), revision: z.int().positive() });
export type ReportDestinationDto = z.infer<typeof ReportDestinationDto>;
export const ReportDestinationChoice = endpoint.pick({ name: true, host: true, port: true, directory: true })
  .extend({ id: z.uuid(), revision: z.int().positive() });
export type ReportDestinationChoice = z.infer<typeof ReportDestinationChoice>;
export const ReportDestinationListQuery = ListQuery.extend({ destinationId: z.uuid().optional(), sort: sortParam(["name"] as const) });
export type ReportDestinationListQuery = z.infer<typeof ReportDestinationListQuery>;
export const SendReportBody = z.strictObject({ destinationId: z.uuid(), destinationRevision: z.int().positive(), idempotencyKey: z.string().trim().min(1).max(128) });
export type SendReportBody = z.infer<typeof SendReportBody>;
const sendState = z.enum(["queued", "sending", "sent", "failed", "unknown"]);
export const ReportSendListQuery = ListQuery.extend({ sort: sortParam(["createdAt","state"] as const), fileId: z.uuid().optional(), state: sendState.optional() });
export type ReportSendListQuery = z.infer<typeof ReportSendListQuery>;
export const ReportSendAttemptDto = z.object({
  ordinal: z.int().min(1).max(4),
  startedAt: z.iso.datetime().nullable(), finishedAt: z.iso.datetime().nullable(),
  outcome: z.enum(["sending", "retry_queued", "sent", "failed", "unknown", "unavailable"]),
  retryAfterSeconds: z.union([z.literal(10), z.literal(30), z.literal(90)]).nullable(),
});
export type ReportSendAttemptDto = z.infer<typeof ReportSendAttemptDto>;
export const ReportSendDto = z.object({
  id: z.uuid(), fileId: z.uuid(), destinationId: z.uuid(), destination: label, filename: z.string(), state: sendState,
  attempts: z.int(), attemptHistory: z.array(ReportSendAttemptDto).max(4), detail: z.string().nullable(), createdAt: z.string(), checkedAt: z.string().nullable(), checking: z.boolean(),
});
export type ReportSendDto = z.infer<typeof ReportSendDto>;

export const CreateReportConfigurationBody = GenerateReportBody.omit({ idempotencyKey: true }).extend({
  id: z.uuid(), name: z.string().trim().min(1).max(160),
});
export type CreateReportConfigurationBody = z.infer<typeof CreateReportConfigurationBody>;
export const RunReportConfigurationBody = GenerateReportBody.pick({ idempotencyKey: true });
export const ReportConfigurationListQuery = ListQuery.extend({ sort: sortParam(["name", "createdAt"] as const) });
export type ReportConfigurationListQuery = z.infer<typeof ReportConfigurationListQuery>;
export const ReportConfigurationDto = z.object({
  id: z.uuid(), name: label, templateId: z.uuid(), templateName: label, archivedDesign: z.boolean(),
  masking: z.enum(["masked", "full"]), createdAt: z.string(),
});
export type ReportConfigurationDto = z.infer<typeof ReportConfigurationDto>;
