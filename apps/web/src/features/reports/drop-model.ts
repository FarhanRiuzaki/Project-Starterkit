import type { ReportDatasetDto, ReportSpec } from "@starterkit/shared/contracts/reports";
import { REPORT_LIMITS } from "@starterkit/shared/reports";
import { addColumn, columnForField, replaceColumn, setGroups, specialColumn, type Special } from "./spec-model";

export type DragItem =
  | { kind: "field"; ref: string; label: string }
  | { kind: "special"; special: Special; label: string }
  | { kind: "column"; id: string; label: string };

export type Placement = "before" | "replace" | "after";
export type DropTarget = { kind: "column"; id: string; at: Placement } | { kind: "group" | "end" };

export function placement(x: number, rect: { left: number; width: number }, kind: DragItem["kind"]): Placement {
  const fraction = (x - rect.left) / Math.max(1, rect.width);
  if (kind !== "field") return fraction < 0.5 ? "before" : "after";
  return fraction < 0.3 ? "before" : fraction > 0.7 ? "after" : "replace";
}

/** The destination index is measured before removing the moving column. */
function move(spec: ReportSpec, id: string, at: number): ReportSpec {
  const from = spec.columns.findIndex(c => c.id === id);
  if (from === -1 || from === at || from + 1 === at) return spec;
  const columns = spec.columns.toSpliced(from, 1);
  columns.splice(at > from ? at - 1 : at, 0, spec.columns[from]!);
  return { ...spec, columns };
}

export function applyDrop(spec: ReportSpec, fields: ReportDatasetDto["fields"], item: DragItem, target: DropTarget) {
  const field = item.kind === "field" ? fields.find(f => f.key === item.ref) : undefined;
  if (target.kind === "group") {
    if (!field || spec.groups.includes(field.key) || spec.groups.length >= REPORT_LIMITS.groups) return { spec };
    return { spec: setGroups(spec, [...spec.groups, field.key]) };
  }
  let index = spec.columns.length;
  if (target.kind === "column") {
    index = spec.columns.findIndex(c => c.id === target.id);
    if (index < 0) return { spec };
    if (target.at === "replace") {
      if (!field) return { spec };
      const old = spec.columns[index]!;
      const replacement = columnForField(field, old.id);
      const column = { ...old, header: replacement.header, content: replacement.content, format: replacement.format,
        layout: { ...old.layout, align: replacement.layout.align },
        total: old.total !== "count" && field.type !== "number" ? "none" as const : old.total };
      return { spec: replaceColumn(spec, column), selected: old.id };
    }
    if (target.at === "after") index++;
  }
  if (item.kind === "column") return { spec: move(spec, item.id, index), selected: item.id };
  if (spec.columns.length >= REPORT_LIMITS.columns) return { spec };
  const column = item.kind === "special" ? specialColumn(item.special) : field ? columnForField(field) : undefined;
  if (!column) return { spec };
  return { spec: addColumn(spec, column, index), selected: column.id };
}
