import { MASK } from "@starterkit/shared/audit";
import type { DataField } from "@starterkit/shared/data-fields";
import type { ReportSpec } from "@starterkit/shared/report-spec";

/** Drafts may contain incomplete selections; activation reports the exact location to the editor. */
export function activationProblem(name: string, spec: ReportSpec, fields: readonly DataField[]): string | null {
  if (!name.trim()) return "name: Enter a report name.";
  if (!spec.columns.length) return "columns: Add an output column.";
  const keys = new Set(fields.map(f => f.key));
  const ids = new Set<string>();
  for (const [i, c] of spec.columns.entries()) {
    const path = `columns.${i}`;
    if (ids.has(c.id)) return `${path}.id: Choose a unique column ID.`;
    ids.add(c.id);
    if (!c.header.trim()) return `${path}.header: Enter a column heading.`;
    if (c.content.kind === "field" && !keys.has(c.content.ref)) return `${path}.content.ref: Select a field in this dataset.`;
    if (c.content.kind === "formula" && !c.content.expression.trim()) return `${path}.content.expression: Enter a formula.`;
  }
  for (const [i, filter] of spec.filters.entries()) {
    if (!keys.has(filter.field)) return `filters.${i}.field: Select a field in this dataset.`;
    const arity = filter.op === "empty" || filter.op === "not_empty" ? 0 : filter.op === "any_of" ? filter.values.length : 1;
    if (filter.values.length !== arity || (filter.op === "any_of" && !arity)) return `filters.${i}.values: Check the values for this operator.`;
  }
  for (const [i, field] of spec.groups.entries()) {
    if (!keys.has(field) || spec.groups.indexOf(field) !== i) return `groups.${i}: Choose a distinct field in this dataset.`;
  }
  if (!spec.output.filename.trim()) return "output.filename: Enter a filename pattern.";
  return null;
}

/** Keep the full design structure for audit while shielding free-form text, expressions and filter operands. */
export function auditSpec(spec: ReportSpec) {
  const protect = (v: string) => v ? MASK : "";
  return { ...spec,
    columns: spec.columns.map(c => ({ ...c, header: protect(c.header),
      ...(c.highlight?.value !== undefined && { highlight: { ...c.highlight, value: protect(c.highlight.value) } }),
      format: c.format.kind === "number" ? { ...c.format, prefix: protect(c.format.prefix), suffix: protect(c.format.suffix) } : c.format,
      content: c.content.kind === "text" ? { ...c.content, value: protect(c.content.value) }
        : c.content.kind === "formula" ? { ...c.content, expression: protect(c.content.expression) }
        : c.content.kind === "field" ? { ...c.content, fallback: protect(c.content.fallback) } : c.content })),
    ...(spec.headerRows && { headerRows: spec.headerRows.map(row => ({ label: protect(row.label), value:
      row.value.kind === "text" ? { kind: "text", text: protect(row.value.text) } : row.value })) }),
    filters: spec.filters.map(f => ({ ...f, values: f.values.map(() => MASK) })),
    sections: Object.fromEntries(Object.entries(spec.sections).map(([k, v]) => [k, protect(v)])),
    output: { ...spec.output, filename: protect(spec.output.filename), textSeparator: protect(spec.output.textSeparator) },
  };
}
