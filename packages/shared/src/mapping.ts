import type { OperationSpec } from "./contracts/integrations";
import { MappingOperationFields, MappingSpec, TargetPath, validSegment, type MappingTarget, type SourceReference, type ValueSource } from "./contracts/mappings";
import type { DataField, DataValue } from "./data-fields";
import { applyTransform } from "./mapping-transforms";
import { maskValue, type OpField } from "./integrations";

export type MappingSample = SourceReference & { fields: readonly DataField[]; values: Readonly<Record<string, DataValue>> };
export type MappingProblem = { path: string; code: string; message: string };
export type FieldTrace = { path: string; refs: string[]; mode: MappingTarget["mode"]; masked: boolean; sample: DataValue };
type Payload = { [key: string]: DataValue | Payload };
type Result<T> = ({ ok: true } & T) | { ok: false; problems: MappingProblem[] };
type Built = { payload: Payload; trace: FieldTrace[] };

export function parseTarget(path: string) {
  return TargetPath.safeParse(path).success ? { ok: true as const, parts: path.split(".") } : { ok: false as const };
}

type StoredRequestFields = Pick<OperationSpec, "method" | "request" | "masked" | "presets"> & { auto?: OperationSpec["auto"] };

/** Project only public request metadata; never copy a preset, auto format or response description. */
export function mappingTargets(operation: StoredRequestFields): Result<{ operationFields: MappingOperationFields }> {
  const objects: MappingOperationFields["objects"] = [];
  const targets: MappingTarget[] = [];
  const problems: MappingProblem[] = [];
  const seen = new Set<string>();
  const masked = new Set(operation.masked);
  const auto = operation.auto ?? {};
  const issue = (path: string, message: string) => {
    if (problems.length < 100) problems.push({ path, code: "unsupported_operation", message });
  };
  if (operation.method === "GET") issue("method", "Choose a POST or PUT operation. The connector sends GET requests without a mapped body.");
  function visit(fields: readonly OpField[], prefix: string, inheritedMask: boolean) {
    for (const field of fields) {
      const path = prefix + field.name;
      if (!validSegment(field.name) || !parseTarget(path).ok || seen.has(path)) {
        issue(path, "Give each request field a unique, unambiguous object-property name.");
        continue;
      }
      seen.add(path);
      const mode = Object.hasOwn(operation.presets, path) ? "fixed" : Object.hasOwn(auto, path) ? "automatic" : "mapped";
      const hide = inheritedMask || masked.has(path);
      if (field.type === "array") {
        if (field.required || mode !== "mapped") issue(path, "Choose an operation without required or transport-filled arrays. Array mapping is unsupported.");
      } else if (field.type === "object") {
        if (mode !== "mapped") issue(path, "Declare fixed and automatic values on scalar leaves.");
        objects.push({ path, required: field.required });
        visit(field.children ?? [], path + ".", hide);
      } else if (field.children?.length) {
        issue(path, "A scalar request field cannot also contain child fields.");
      } else {
        targets.push({
          path, type: field.type, required: field.required, nullable: field.nullable === true, mode, masked: hide,
          ...(field.maxLength !== undefined && { maxLength: field.maxLength })
        });
      }
    }
  }
  visit(operation.request, "", false);
  for (const path of [...Object.keys(operation.presets), ...Object.keys(auto)]) {
    if (!seen.has(path)) issue(path, "Transport values must name a declared scalar leaf outside an array.");
  }
  return problems.length ? { ok: false, problems } : { ok: true, operationFields: { objects, targets } };
}

const parent = (path: string) => path.includes(".") ? path.slice(0, path.lastIndexOf(".")) : "";
function writePath(payload: Payload, path: string, value: Payload | DataValue) {
  const parts = path.split(".");
  let obj = payload;
  for (const p of parts.slice(0, -1)) {
    if (!Object.hasOwn(obj, p)) obj[p] = {};
    obj = obj[p] as Payload;
  }
  obj[parts.at(-1)!] = value;
}

class ValueProblem extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

function resolve(source: ValueSource, values: MappingSample["values"], catalog: Map<string, DataField>,
  tables: Map<string, Map<DataValue, DataValue>>) {
  const refs = new Set<string>();
  let masked = false;
  function read(field: Extract<ValueSource, { kind: "field" }>) {
    const meta = catalog.get(field.key);
    if (!meta) throw new ValueProblem("unknown_source", "Choose a declared field from this source version.");
    if (!Object.hasOwn(values, field.key)) throw new ValueProblem("missing_source", "The sample is missing this source field.");
    refs.add(field.key);
    masked ||= meta.sensitive;
    const raw = values[field.key];
    if (!(raw === null || typeof raw === "string" || typeof raw === "boolean" || typeof raw === "number" && Number.isFinite(raw))) {
      throw new ValueProblem("type", "The source must return a scalar value.");
    }
    return field.transforms.reduce<DataValue>((value, t) => applyTransform(value, t, meta), raw);
  }
  let value: DataValue;
  switch (source.kind) {
    case "constant": value = source.value; break;
    case "field": value = read(source); break;
    case "template": {
      const parts = source.tokens.map(tok => tok.kind === "literal" ? tok.text : read(tok));
      value = parts.some(v => v === null) ? null : parts.join("");
      break;
    }
    case "lookup": {
      const table = tables.get(source.table);
      if (!table) throw new ValueProblem("unknown_lookup", "Choose a lookup table in this mapping.");
      const key = source.key.kind === "field" ? read(source.key) : source.key.value;
      if (table.has(key)) value = table.get(key)!;
      else if (source.fallback !== undefined) value = source.fallback;
      else throw new ValueProblem("lookup_miss", "Add a matching lookup row or a fallback.");
      break;
    }
  }
  return { value, refs: [...refs], masked };
}

function checkValue(target: MappingTarget, value: DataValue) {
  if (value === null) {
    if (!target.nullable) throw new ValueProblem("null", "This target does not accept null.");
    return;
  }
  const type = target.type === "numeric" ? "number" : target.type;
  if (typeof value !== type) throw new ValueProblem("type", type === "number" ?
    "Supply a number for this target. Map exact money strings to a string target." : "Choose a value matching the declared target type.");
  if (typeof value === "string" && target.maxLength !== undefined && [...value].length > target.maxLength) {
    throw new ValueProblem("max_length", "The mapped text exceeds the target's maximum length.");
  }
}

function contractProblems(issues: readonly { path: readonly PropertyKey[] }[]): Result<never> {
  return { ok: false, problems: issues.slice(0, 100).map(i => ({ path: i.path.join("."), code: "invalid_spec", message: "Check the mapping's declared fields, values and limits." })) };
}

/** Evaluate an authorized provider sample. Only payload is for execution; trace and previewPayload are safe for display. */
export function buildPayload(input: MappingSpec, sample: MappingSample, operationFields: MappingOperationFields): Result<Built> {
  const parsed = MappingSpec.safeParse(input);
  if (!parsed.success) return contractProblems(parsed.error.issues);
  const spec = parsed.data;
  if (sample.key !== spec.source.key || sample.version !== spec.source.version) {
    return { ok: false, problems: [{ path: "source", code: "source_version", message: "Choose the source version captured by this mapping." }] };
  }
  const metadata = MappingOperationFields.safeParse(operationFields);
  if (!metadata.success) return contractProblems(metadata.error.issues);
  const { objects, targets } = metadata.data;
  const problems: MappingProblem[] = [];
  const issue = (path: string, code: string, message: string) => {
    if (problems.length < 100) problems.push({ path, code, message });
  };
  const objectPaths = new Set(objects.map(o => o.path));
  const leaves = new Set(targets.map(t => t.path));
  const all = new Set<string>();
  for (const { path } of [...objects, ...targets]) {
    if (all.has(path) || parent(path) && !objectPaths.has(parent(path))) {
      issue(path, "invalid_target", "Use a unique declared leaf under declared object parents.");
    }
    all.add(path);
  }
  if (problems.length) return { ok: false, problems };
  for (const path of Object.keys(spec.fields)) {
    if (!leaves.has(path)) issue(path, "unknown_target", "Choose a declared request leaf.");
  }
  const activeObjects = new Set<string>([""]);
  // An assigned or transport-owned leaf materializes its parents, even when a parent was optional.
  for (const target of targets) {
    if (target.mode === "mapped" && !Object.hasOwn(spec.fields, target.path)) continue;
    for (let p = parent(target.path); p; p = parent(p)) activeObjects.add(p);
  }
  const payload: Payload = {};
  for (const obj of [...objects].sort((a, b) => a.path.length - b.path.length)) {
    if (obj.required && activeObjects.has(parent(obj.path))) activeObjects.add(obj.path);
    if (activeObjects.has(obj.path)) writePath(payload, obj.path, {});
  }

  const catalog = new Map(sample.fields.map(f => [f.key, f]));
  const tables = new Map(spec.lookups.map(t => [t.name, new Map(t.rows.map(r => [r.key, r.value]))]));
  const trace: FieldTrace[] = [];
  for (const target of targets) {
    const assigned = Object.hasOwn(spec.fields, target.path);
    if (target.mode !== "mapped") {
      if (assigned) issue(target.path, "owned_target", "The connector fills this field. Remove its mapping.");
      trace.push({ path: target.path, mode: target.mode, refs: [], masked: true, sample: null });
    } else if (!assigned) {
      if (target.required && activeObjects.has(parent(target.path))) issue(target.path, "required", "Map this required request field.");
    } else {
      try {
        const source = spec.fields[target.path]!;
        if (source.kind === "field" && target.type !== "string" && source.transforms.some(t => t.kind === "moneyMinor" || t.kind === "moneyMajor")) {
          throw new ValueProblem("type", "Map exact money strings to a string target.");
        }
        const { value, refs, masked } = resolve(source, sample.values, catalog, tables);
        checkValue(target, value);
        // Targets are scalar leaves. Use the connector maskTree leaf formatter for its configured masks.
        const display = masked ? "••••" : target.masked && value !== null ? maskValue(String(value)) : value;
        writePath(payload, target.path, value);
        trace.push({ path: target.path, mode: target.mode, refs, masked: masked || target.masked, sample: display });
      } catch (err) {
        if (err instanceof ValueProblem) issue(target.path, err.code, err.message);
        else issue(target.path, "transform", "Check the transform's input type, date, currency declaration and format.");
      }
    }
  }
  return problems.length ? { ok: false, problems } : { ok: true, payload, trace };
}

/** Construct preview JSON from redacted trace, including placeholders for transport-owned values. */
export function previewPayload(result: Built): Payload {
  const out: Payload = structuredClone(result.payload);
  for (const t of result.trace) {
    writePath(out, t.path, t.mode === "mapped" ? t.sample : t.mode === "fixed" ? "[Fixed]" : "[Auto generated]");
  }
  return out;
}
