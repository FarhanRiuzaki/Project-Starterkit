import type { DataField } from "@starterkit/shared/data-fields";
import { DEFAULT_COLUMN_FORMATS } from "@starterkit/ui/lib/column-format";
import type { ReportSpec } from "@starterkit/shared/report-spec";
import { REPORT_LIMITS } from "@starterkit/shared/reports";

export type ReportColumn = ReportSpec["columns"][number];

export function columnForField(field: DataField, id: string = crypto.randomUUID()): ReportColumn {
  return {
    id, header: field.label, content: { kind: "field", ref: field.key, fallback: "" },
    format: { ...DEFAULT_COLUMN_FORMATS[field.type === "boolean" ? "text" : field.type] },
    layout: { align: field.type === "number" ? "right" : "left", width: 20 }, total: "none",
  };
}

export type Special = "formula" | "text" | "rownum";

export function specialColumn(kind: Special, id: string = crypto.randomUUID()): ReportColumn {
  const column: ReportColumn = {
    id, header: "Row number", content: { kind: "rownum" }, format: { ...DEFAULT_COLUMN_FORMATS.number },
    layout: { align: "right", width: 20 }, total: "none",
  };
  if (kind === "rownum") return column;
  return { ...column, header: kind === "formula" ? "Formula" : "Text", layout: { align: "left", width: 20 },
    content: kind === "formula" ? { kind, expression: "" } : { kind, value: "" }, format: { ...DEFAULT_COLUMN_FORMATS.text } };
}

export function addColumn(spec: ReportSpec, column: ReportColumn, at = spec.columns.length): ReportSpec {
  if (spec.columns.length >= REPORT_LIMITS.columns || spec.columns.some(c => c.id === column.id)) return spec;
  return { ...spec, columns: spec.columns.toSpliced(at, 0, column) };
}

export function moveColumns(spec: ReportSpec, ids: string[]): ReportSpec {
  const columns = new Map(spec.columns.map(column => [column.id, column]));
  if (ids.length !== columns.size || new Set(ids).size !== ids.length || ids.some(id => !columns.has(id))) return spec;
  return { ...spec, columns: ids.map(id => columns.get(id)!) };
}

export function replaceColumn(spec: ReportSpec, column: ReportColumn): ReportSpec {
  return { ...spec, columns: spec.columns.map(c => c.id === column.id ? column : c) };
}

export function duplicateColumn(spec: ReportSpec, id: string, newId: string): ReportSpec {
  const index = spec.columns.findIndex(c => c.id === id);
  if (index < 0 || spec.columns.length >= REPORT_LIMITS.columns || spec.columns.some(c => c.id === newId)) return spec;
  return { ...spec, columns: spec.columns.toSpliced(index + 1, 0, { ...spec.columns[index]!, id: newId }) };
}

export function removeColumn(spec: ReportSpec, id: string): ReportSpec {
  return { ...spec, columns: spec.columns.filter(column => column.id !== id) };
}
export function setGroups(spec: ReportSpec, groups: string[]): ReportSpec {
  return { ...spec, groups: [...new Set(groups)].slice(0, REPORT_LIMITS.groups) };
}
export function setSection(spec: ReportSpec, key: keyof ReportSpec["sections"], value: string): ReportSpec {
  return { ...spec, sections: { ...spec.sections, [key]: value } };
}
export function setOutputFormat(spec: ReportSpec, format: ReportSpec["output"]["format"]): ReportSpec {
  return { ...spec, output: { ...spec.output, format } };
}
