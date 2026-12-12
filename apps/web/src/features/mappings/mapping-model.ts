import type {
  MappingPreviewDto,
  MappingSourceDto,
  MappingSpec,
  MappingTarget,
  ValueSource,
} from "@starterkit/shared/contracts/mappings";
import type { ConnectorBindingDto } from "@starterkit/shared/contracts/integrations";
import type { FieldMapGraph, TargetField } from "@starterkit/ui/lib/field-map";

export type Pin = MappingSpec["operation"];
export type OperationChoice = { id: string; label: string; pin: Pin; targets: MappingTarget[]; dev: boolean };
export function operationChoices(bindings: readonly ConnectorBindingDto[]): OperationChoice[] {
  return bindings
    .filter((binding) => binding.enabled)
    .flatMap((binding) =>
      binding.operations.flatMap((op) =>
        op.fields && !op.problems.length
          ? [
              {
                id: JSON.stringify([binding.id, op.key]),
                label: `${binding.name} · ${op.name}`,
                dev: binding.environments.includes("dev"),
                targets: op.fields.targets,
                pin: {
                  bindingId: binding.id,
                  operationKey: op.key,
                  connectorVersionId: op.connectorVersionId,
                  schemaHash: op.schemaHash,
                },
              },
            ]
          : [],
      ),
    );
}
export const samePin = (a: Pin, b: Pin) =>
  a.bindingId === b.bindingId &&
  a.operationKey === b.operationKey &&
  a.connectorVersionId === b.connectorVersionId &&
  a.schemaHash === b.schemaHash;
export function assignment(spec: MappingSpec, path: string): ValueSource | undefined {
  return Object.hasOwn(spec.fields, path) ? spec.fields[path] : undefined;
}
export function setValue(spec: MappingSpec, path: string, value: ValueSource | null): MappingSpec {
  const fields = { ...spec.fields };
  if (value) fields[path] = value;
  else delete fields[path];
  return { ...spec, fields };
}
export const fieldRef = (key: string): Extract<ValueSource, { kind: "field" }> => ({ kind: "field", key, transforms: [] });
function refs(value: ValueSource): string[] {
  switch (value.kind) {
    case "field":
      return [value.key];
    case "template":
      return value.tokens.flatMap((token) => (token.kind === "field" ? [token.key] : []));
    case "lookup":
      return refs(value.key);
    case "constant":
      return [];
  }
}
export type MappingEdit = { next: MappingSpec; explanation?: string; confirmLookup?: true };
export function connectField(spec: MappingSpec, key: string, path: string): MappingEdit {
  const old = assignment(spec, path),
    field = fieldRef(key);
  if (!old) return { next: setValue(spec, path, field) };
  if (refs(old).includes(key)) return { next: spec };
  const original = old.kind === "lookup" ? old.key : old;
  const tokens =
    original.kind === "template"
      ? original.tokens
      : original.kind === "field"
        ? [original]
        : [{ kind: "literal" as const, text: String(original.value ?? "") }];
  const next = setValue(spec, path, { kind: "template", tokens: [...tokens, field] });
  if (old.kind === "lookup")
    return {
      next,
      confirmLookup: true,
      explanation:
        "The template uses the lookup key and its transforms. It replaces the lookup result and fallback. The named table stays available.",
    };
  return { next, explanation: "Combined the values into an ordered template. Edit its tokens in Settings, or choose Undo." };
}
export function changeOperation(spec: MappingSpec, pin: Pin, targets: MappingTarget[], previous: MappingTarget[] = []) {
  const fields = { ...spec.fields };
  const invalidated = Object.keys(fields).filter((path) => {
    const old = previous.find((t) => t.path === path);
    const next = targets.find((t) => t.path === path);
    return !next || next.mode !== "mapped" || (old && old.type !== next.type);
  });
  for (const path of invalidated) delete fields[path];
  return { next: { ...spec, operation: pin, fields }, invalidated };
}
export function graphOf(
  spec: MappingSpec,
  source: MappingSourceDto | undefined,
  targets: MappingTarget[],
  preview?: MappingPreviewDto,
): FieldMapGraph {
  const keys = new Set(source?.fields.map((f) => f.key));
  const declared = new Set(targets.map((t) => t.path));
  const rows: TargetField[] = targets.map((target) => {
    const value = assignment(spec, target.path),
      trace = preview?.trace.find((t) => t.path === target.path);
    const invalid = preview?.problems.some((p) => p.path === target.path) || (value && refs(value).some((key) => !keys.has(key)));
    return {
      ...target,
      label: target.path,
      state:
        target.mode === "automatic"
          ? "auto"
          : target.mode === "fixed"
            ? "fixed"
            : invalid
              ? "invalid"
              : value
                ? "mapped"
                : "unmapped",
      example:
        trace &&
        (trace.mode === "fixed"
          ? "Fixed by connector"
          : trace.mode === "automatic"
            ? "Generated on send"
            : trace.masked
              ? "Masked"
              : String(trace.sample ?? "null")),
    };
  });
  for (const path of Object.keys(spec.fields))
    if (!declared.has(path)) rows.push({ path, label: path, type: "Unavailable target", state: "invalid", required: false });
  return {
    sources: source ? [{ id: source.key, label: source.label, fields: source.fields }] : [],
    targets: rows,
    edges: Object.entries(spec.fields).flatMap(([targetPath, v]) =>
      [...new Set(refs(v))].map((sourceKey) => ({ sourceKey, targetPath })),
    ),
  };
}
