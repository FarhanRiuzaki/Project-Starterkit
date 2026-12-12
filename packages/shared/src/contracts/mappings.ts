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
