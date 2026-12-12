import { ListQuery, sortParam } from "./common";
import { z } from "zod";
import { DATE_PATTERNS } from "@starterkit/ui/lib/column-format";
import { APP_TIME_ZONE } from "@starterkit/ui/lib/format";
import { RESERVED_NAMES } from "../integrations";

const MAX_SPEC_BYTES = 65_536;
const fitsSpec = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length <= MAX_SPEC_BYTES;
const atom = z.union([z.string(), z.number(), z.boolean(), z.null()]);
const key = z.string().min(1).max(128);
const side = z.enum(["left", "right"]);
const width = z.int().min(1).max(200);
const zone = z.string().max(100).refine((timeZone) => {
  try { new Intl.DateTimeFormat("en", { timeZone }); return true; }
  catch { return false; }
}, "Choose a valid time zone.");

export const Transform = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("trim") }), z.strictObject({ kind: z.literal("upper") }),
  z.strictObject({ kind: z.literal("lower") }), z.strictObject({ kind: z.literal("abs") }),
  z.strictObject({ kind: z.literal("default"), value: atom }),
  z.strictObject({ kind: z.literal("pad"), side, width, fill: z.string().refine(c => [...c].length === 1, "Use one fill character.") }),
  z.strictObject({ kind: z.literal("truncate"), side, width }),
  z.strictObject({ kind: z.literal("date"), pattern: z.enum(DATE_PATTERNS), timeZone: zone.default(APP_TIME_ZONE) }),
  z.strictObject({ kind: z.literal("moneyMajor"), decimals: z.int().min(0).max(4) }),
  z.strictObject({ kind: z.literal("moneyMinor") }),
]);
export type Transform = z.infer<typeof Transform>;

export const SourceReference = z.strictObject({ key, version: z.int().positive() });
export type SourceReference = z.infer<typeof SourceReference>;

const field = z.strictObject({ kind: z.literal("field"), key, transforms: z.array(Transform).max(20) });
const constant = z.strictObject({ kind: z.literal("constant"), value: atom });
export const ValueSource = z.discriminatedUnion("kind", [
  field, constant,
  z.strictObject({
    kind: z.literal("template"), tokens: z.array(z.discriminatedUnion("kind", [
      z.strictObject({ kind: z.literal("literal"), text: z.string() }), field,
    ])).min(1)
  }),
  z.strictObject({ kind: z.literal("lookup"), table: key, key: z.discriminatedUnion("kind", [field, constant]), fallback: atom.optional() }),
]);
export type ValueSource = z.infer<typeof ValueSource>;
export const LookupTable = z.strictObject({ name: key, rows: z.array(z.strictObject({ key: atom, value: atom })).max(500) })
  .refine(t => new Set(t.rows.map(r => r.key)).size === t.rows.length, "Use each lookup key only once.");
export type LookupTable = z.infer<typeof LookupTable>;

export function validSegment(part: string) {
  return part.length > 0 && part.trim() === part && !/^\d+$/.test(part)
    && !/[.\[\]{}*?$\\/]/.test(part) && !Array.from(part).some(c => c.charCodeAt(0) < 32)
    && !RESERVED_NAMES.includes(part);
}
export const TargetPath = z.string().min(1).max(300).refine(p => p.split(".").every(validSegment),
  "Use a declared object leaf with named segments and no array indices or reserved names.");
export const MappingTarget = z.strictObject({
  path: TargetPath, type: z.enum(["string", "numeric", "boolean"]), required: z.boolean(), nullable: z.boolean(),
  maxLength: z.int().positive().optional(), mode: z.enum(["mapped", "fixed", "automatic"]), masked: z.boolean(),
});
export type MappingTarget = z.infer<typeof MappingTarget>;
export const MappingOperationFields = z.strictObject({
  objects: z.array(z.strictObject({ path: TargetPath, required: z.boolean() })), targets: z.array(MappingTarget),
});
export type MappingOperationFields = z.infer<typeof MappingOperationFields>;

const structure = z.strictObject({
  schemaVersion: z.literal(1), source: SourceReference,
  operation: z.strictObject({
    bindingId: z.uuid(), connectorVersionId: z.uuid(), operationKey: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
    schemaHash: z.string().regex(/^[0-9a-f]{64}$/)
  }),
  fields: z.record(TargetPath, ValueSource),
  lookups: z.array(LookupTable).max(20).refine(t => new Set(t.map(v => v.name)).size === t.length, "Give each lookup table a unique name."),
});
// Inspect the original keys before the record parser discards reserved object keys.
export const MappingSpec = z.unknown().superRefine((input, ctx) => {
  if (!input || typeof input !== "object") return;
  if ("fields" in input && input.fields && typeof input.fields === "object") {
    const paths = Object.keys(input.fields);
    if (paths.length > 300) ctx.addIssue({ code: "custom", path: ["fields"], message: "Map at most 300 targets." });
    if (paths.some(p => !TargetPath.safeParse(p).success)) ctx.addIssue({ code: "custom", path: ["fields"], message: "Use declared, safe object leaf paths." });
  }
  try {
    if (fitsSpec(input)) return;
  } catch { /* Non-JSON values cannot be persisted. */ }
  ctx.addIssue({ code: "custom", message: "Use a JSON mapping specification of at most 64 KiB." });
}).pipe(structure).refine(fitsSpec, "The mapping with its defaults must fit in 64 KiB.");
export type MappingSpec = z.infer<typeof MappingSpec>;

const positive = z.int().positive();
const name = z.string().trim().min(1).max(120);
const subjectId = z.string().trim().min(1).max(128);
const idempotencyKey = z.string().trim().min(1).max(128);
export const MappingSourceListQuery = ListQuery.extend({ sort: sortParam(["label", "key"]) });
export type MappingSourceListQuery = z.infer<typeof MappingSourceListQuery>;
export const MappingSourceDto = SourceReference.extend({ label: z.string(), fields: z.array(z.object({
  key, label: z.string(), type: z.enum(["text","number","date","boolean"]), sensitive: z.boolean(),
  currencyField: key.optional(), money: z.object({ currency: z.string(), exponent: z.int() }).optional(),
})) });
export type MappingSourceDto = z.infer<typeof MappingSourceDto>;
export const MappingListQuery = ListQuery.extend({ sort: sortParam(["name", "createdAt"]) });
export type MappingListQuery = z.infer<typeof MappingListQuery>;
// The input pipe checks untrusted original keys before parsing the structure. Document that structure for request bodies.
const inputSpec = MappingSpec.meta({ $ref: "MappingSpecBody.json" });
export const CreateMappingBody = z.strictObject({ name, spec: inputSpec });
export type CreateMappingBody = z.infer<typeof CreateMappingBody>;
export const UpdateMappingBody = z.strictObject({ archived: z.boolean() });
export type UpdateMappingBody = z.infer<typeof UpdateMappingBody>;
export const MappingRevisionBody = z.strictObject({ revision: positive });
export type MappingRevisionBody = z.infer<typeof MappingRevisionBody>;
export const SaveMappingVersionBody = MappingRevisionBody.extend({ spec: inputSpec });
export type SaveMappingVersionBody = z.infer<typeof SaveMappingVersionBody>;
export const SubmitMappingVersionBody = MappingRevisionBody.extend({ subjectId });
export type SubmitMappingVersionBody = z.infer<typeof SubmitMappingVersionBody>;
export const ReviewMappingVersionBody = MappingRevisionBody.extend({ override: z.boolean().optional(), comment: z.string().trim().min(1).max(500).optional() });
export type ReviewMappingVersionBody = z.infer<typeof ReviewMappingVersionBody>;
export const PreviewMappingBody = MappingRevisionBody.extend({ subjectId, spec: inputSpec.optional() });
export type PreviewMappingBody = z.infer<typeof PreviewMappingBody>;
export const MappingPreviewDto = z.object({ revision: positive, payload: z.record(z.string(), z.json()).nullable(),
  trace: z.array(z.object({ path: z.string(), refs: z.array(z.string()), mode: MappingTarget.shape.mode, masked: z.boolean(), sample: atom })),
  problems: z.array(z.object({ path: z.string(), code: z.string(), message: z.string() })),
});
export type MappingPreviewDto = z.infer<typeof MappingPreviewDto>;
export const MappingDto = z.object({ id: z.uuid(), spaceId: z.uuid(), name, archived: z.boolean(), createdAt: z.string() });
export type MappingDto = z.infer<typeof MappingDto>;
export const MappingVersionSummary = z.object({ id: z.uuid(), mappingId: z.uuid(), version: positive, revision: positive,
  status: z.enum(["draft","in_review","published","retired"]), makerId: z.uuid(), submittedBy: z.uuid().nullable(),
  submittedAt: z.string().nullable(), decidedBy: z.uuid().nullable(), decidedAt: z.string().nullable(), reviewComment: z.string().nullable(),
  overrideReason: z.string().nullable(), specHash: z.string(),
});
export type MappingVersionSummary = z.infer<typeof MappingVersionSummary>;
export const MappingVersionDto = MappingVersionSummary.extend({ spec: MappingSpec });
export type MappingVersionDto = z.infer<typeof MappingVersionDto>;
export const MappingDetailDto = MappingDto.extend({ versions: z.array(MappingVersionSummary) });
export type MappingDetailDto = z.infer<typeof MappingDetailDto>;
export const TestMappingBody = z.strictObject({ subjectId, idempotencyKey, environment: z.literal("dev").optional() });
export type TestMappingBody = z.infer<typeof TestMappingBody>;
export const MappingExecutionListQuery = ListQuery.extend({ sort: sortParam(["createdAt","status"]) });
export type MappingExecutionListQuery = z.infer<typeof MappingExecutionListQuery>;
export const ExecutionDto = z.object({ id: z.uuid(), mappingId: z.uuid(), versionId: z.uuid(), actorId: z.uuid(), subjectId,
  environment: z.enum(["dev","prod"]), status: z.enum(["queued","running","succeeded","failed","unknown"]),
  operationCallId: z.uuid().nullable(), createdAt: z.string(), finishedAt: z.string().nullable(),
});
export type ExecutionDto = z.infer<typeof ExecutionDto>;
