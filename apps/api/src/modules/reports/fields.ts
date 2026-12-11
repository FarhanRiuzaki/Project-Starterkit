import type { DataField, DataValue } from "@starterkit/shared/data-fields";
import type { ReportSpec } from "@starterkit/shared/report-spec";
import { REPORT_LIMITS } from "@starterkit/shared/reports";
import { appDate, appDayStart } from "@starterkit/ui/lib/format";

export type Values = Readonly<Record<string, DataValue>>;
export type Problem = { path: string; message: string };
export class ReportProblem extends Error {
  constructor(readonly path: string, message: string) { super(message); }
}
const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const iso = /^(\d{4}-\d{2}-\d{2})(?:T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d))?$/;

/** Return a scalar with an explicit type. Error copy never contains a source or operand value. */
export function typedValue(type: DataField["type"], value: unknown, path: string): DataValue {
  if (value === null) return null;
  if (typeof value === "string" && value.length > REPORT_LIMITS.resultLength) throw new ReportProblem(path, "The input exceeds 10,000 characters.");
  switch (type) {
    case "text": if (typeof value === "string") return value; break;
    case "boolean": if (typeof value === "boolean") return value; break;
    case "number": {
      const n = typeof value === "string" && decimal.test(value.trim()) ? Number(value) : value;
      if (typeof n === "number" && Number.isFinite(n)) return n;
      break;
    }
    case "date": {
      const day = typeof value === "string" && iso.exec(value)?.[1];
      if (day && Number.isFinite(appDayStart(day)) && appDate(appDayStart(day)) === day && Number.isFinite(Date.parse(value as string))) return value as string;
      break;
    }
  }
  throw new ReportProblem(path, `Supply a valid ${type} value or null.`);
}

export function fieldValue(f: DataField, values: Values, path: string) {
  if (!Object.hasOwn(values, f.key)) throw new ReportProblem(path, "A referenced field is missing from the source record.");
  return typedValue(f.type, values[f.key], path);
}
type Filter = ReportSpec["filters"][number];
const dateInstant = (value: string) => value.length === 10 ? appDayStart(value) : Date.parse(value);
const comparable = (type: DataField["type"], value: DataValue) =>
  type === "date" && typeof value === "string" ? dateInstant(value) : value;

export function groupKeyOf(field: DataField, values: Values, path: string): string {
  const value = fieldValue(field, values, path);
  if (field.type !== "date" || typeof value !== "string") return JSON.stringify(value);
  const instant = dateInstant(value);
  const utc = new Date(instant).toISOString();
  if (/^\d{4}-/.test(utc)) return JSON.stringify(utc);
  // At either end of the four-digit input range, UTC can fall in year -1 or 10000.
  // Represent those instants with a fixed legal offset so the date formatter can still read the key.
  const offsetMs = (23 * 60 + 59) * 60_000;
  const local = new Date(instant + (instant < 0 ? offsetMs : -offsetMs)).toISOString().slice(0, -1);
  return JSON.stringify(local + (instant < 0 ? "+23:59" : "-23:59"));
}

export function filterOf(filter: Filter, field: DataField, path: string) {
  const { op, values } = filter;
  const many = op === "any_of", none = op === "empty" || op === "not_empty";
  if (many ? !values.length : values.length !== (none ? 0 : 1)) throw new ReportProblem(path + ".values", "Choose the values required by this operator.");
  if ((op === "contains" && field.type !== "text") || ((op === "lt" || op === "gt") && !["date", "number"].includes(field.type))) {
    throw new ReportProblem(path + ".op", "Select an operator for this field type.");
  }
  const operands = values.map((v, i) => comparable(field.type, typedValue(field.type, v, path + ".values." + i)));
  const first = operands[0];
  if (first === null && ["contains", "gt", "lt"].includes(op)) throw new ReportProblem(path + ".values", "Enter a comparison value.");
  return (row: Values): boolean => {
    const v = comparable(field.type, fieldValue(field, row, path + ".field"));
    switch (op) {
      case "is": return v === first;
      case "is_not": return v !== first;
      case "any_of": return operands.includes(v);
      case "empty": return v === null || v === "";
      case "not_empty": return v !== null && v !== "";
      case "contains": return typeof v === "string" && typeof first === "string" && v.includes(first);
      case "gt": return typeof v === "number" && typeof first === "number" && v > first;
      case "lt": return typeof v === "number" && typeof first === "number" && v < first;
    }
  };
}
