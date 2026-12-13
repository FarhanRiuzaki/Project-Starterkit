import { MASK } from "@starterkit/shared/audit";
import type { DataField, DataValue } from "@starterkit/shared/data-fields";
import { reportPatterns, sectionOn, type ReportSpec } from "@starterkit/shared/report-spec";
import { REPORT_LIMITS as L } from "@starterkit/shared/reports";
import { DEFAULT_COLUMN_FORMATS, formatColumnValue, type ColumnFormat } from "@starterkit/ui/lib/column-format";
import { fieldValue, filterOf, groupKeyOf, ReportProblem, typedValue, type Problem, type Values } from "./fields";
import { compileFormula } from "./formula";

export type RenderedRow = { cells: DataValue[]; masked: boolean[]; groupKey: string[] };
export type CompiledReport = {
  ok: true; spec: ReportSpec; refs: ReadonlySet<string>; masked: boolean[];
  headerFields: ReadonlyMap<string, DataField>;
  groupHeadings: readonly { label: string; format: ColumnFormat; dateFallback: boolean }[];
  matches(values: Values): boolean; renderRow(values: Values, ordinal?: number): RenderedRow;
};
type Column = ReportSpec["columns"][number];
type Read = (v: Values, ordinal: number, budget: { remaining: number }) => DataValue;
export type TokenContext = { name: string; date: string; parameters: Values };
const token = /\{(name|date|param\.[A-Za-z][A-Za-z0-9_]{0,63})\}/g;

export function fillReportTokens(pattern: string, ctx: TokenContext, path: string) {
  const result = pattern.replace(token, (_, k: string) => {
    if (k === "name" || k === "date") return ctx[k];
    const key = k.slice(6);
    if (!Object.hasOwn(ctx.parameters, key)) throw new ReportProblem(path, `Supply the ${key} parameter.`);
    return String(ctx.parameters[key] ?? "");
  });
  if (result.length > L.resultLength) throw new ReportProblem(path, "Shorten the expanded text to 10,000 characters.");
  return result;
}

export function displayCell(v: DataValue, format: ColumnFormat, masked: boolean, path: string): string {
  if (masked) return MASK;
  if (v === null || v === "") return "";
  if (format.kind !== "text") typedValue(format.kind, v, path);
  const text = formatColumnValue(v, format);
  if (text.length > L.resultLength) throw new ReportProblem(path, "Shorten this formatted value to 10,000 characters.");
  return text;
}

export function compileReport(spec: ReportSpec, fields: readonly DataField[]): CompiledReport | { ok: false; problems: Problem[] } {
  const problems: Problem[] = [], refs = new Set<string>(), masked: boolean[] = [];
  const catalog = new Map(fields.map(f => [f.key, f]));
  const problem = (path: string, message: string) => { problems.push({ path, message }); };
  const lookup = (key: string, path: string, membership = false) => {
    const f = catalog.get(key);
    if (!f) problem(path, "Select a field in this dataset.");
    else {
      refs.add(key);
      if (membership && spec.output.masking === "masked" && f.sensitive) problem(path, "Choose a non-sensitive field for masked reports.");
    }
    return f;
  };
  const predicates = spec.filters.flatMap((filter, i) => {
    const path = "filters." + i;
    const f = lookup(filter.field, path + ".field", true);
    if (!f) return [];
    try { return [filterOf(filter, f, path)]; }
    catch (e) { if (!(e instanceof ReportProblem)) throw e; problem(e.path, e.message); return []; }
  });
  const groups = spec.groups.flatMap((key, i) => {
    if (spec.groups.indexOf(key) !== i) problem("groups." + i, "Choose a distinct group field.");
    const f = lookup(key, "groups." + i, true);
    return f ? [f] : [];
  });
  const headerFields = new Map<string, DataField>();
  if (sectionOn(spec, "header")) spec.headerRows?.forEach(({ value }, index) => {
    if (value.kind !== "field" && value.kind !== "sum") return;
    const path = `headerRows.${index}.value.ref`;
    const field = lookup(value.ref, path);
    if (field) {
      headerFields.set(field.key, field);
      if (value.kind === "sum" && field.type !== "number") problem(path, "Choose a numeric field to sum.");
    }
  });
  for (const { path, pattern } of [...reportPatterns(spec), { path: "output.filename", pattern: spec.output.filename }]) {
    if (/[{}]/.test(pattern.replace(token, ""))) problem(path, "Use {name}, {date} or {param.key} tokens.");
  }
  const ids = new Set<string>();
  if (!spec.columns.length) problem("columns", "Add an output column.");
  if (!spec.output.filename.trim()) problem("output.filename", "Enter a filename pattern.");
  const readers = spec.columns.map((col: Column, i): Read => {
    const path = "columns." + i;
    const { content } = col;
    if (!col.header.trim()) problem(path + ".header", "Enter a column heading.");
    if (ids.has(col.id)) problem(path + ".id", "Choose a unique column ID.");
    ids.add(col.id);
    let read: Read = () => null, sensitive = false, type: DataField["type"] | "null" = "null";
    switch (content.kind) {
      case "text": type = "text"; read = () => content.value; break;
      case "rownum": type = "number"; read = (_, ordinal) => ordinal; break;
      case "field": {
        const f = lookup(content.ref, path + ".content.ref");
        if (f) {
          type = f.type;
          sensitive = f.sensitive;
          read = v => fieldValue(f, v, path + ".content.ref");
        }
        break;
      }
      case "formula": {
        const formula = compileFormula(content.expression, fields);
        const loc = path + ".content.expression";
        if (!formula.ok) { problem(loc, formula.error); break; }
        type = formula.type;
        for (const ref of formula.refs) {
          refs.add(ref);
          if (catalog.get(ref)!.sensitive) sensitive = true;
        }
        read = (v, _, budget) => {
          try { return formula.run(v, budget); }
          catch (e) { throw new ReportProblem(loc, e instanceof Error ? e.message : "The formula could not evaluate this record."); }
        };
      }
    }
    const format = col.format.kind;
    const compatible = format === "text" || type === "null" || type === "text" || type === format;
    if (!compatible) problem(path + ".format", `Select a display format for ${type} content.`);
    if (["avg", "sum", "min", "max"].includes(col.total) && type !== "number") problem(path + ".total", "Select a numeric column for this total.");
    const hide = sensitive && spec.output.masking === "masked";
    masked.push(hide);
    return hide ? () => MASK : read;
  });
  if (problems.length) return { ok: false, problems };
  const groupHeadings = groups.map(field => {
    const col = spec.columns.find(c => c.content.kind === "field" && c.content.ref === field.key);
    const format: ColumnFormat = field.type === "date" && col?.format.kind !== "date"
      ? { kind: "date", pattern: "yyyy-MM-dd" } : col?.format ?? DEFAULT_COLUMN_FORMATS.text;
    return { label: col?.header ?? field.key, format, dateFallback: field.type === "date" && col?.format.kind !== "date" };
  });
  return { ok: true, spec, refs, masked, headerFields, groupHeadings, matches: values => predicates.every(p => p(values)), renderRow(values, ordinal = 1) {
    const budget = { remaining: Number(L.stepsPerRow) };
    return { cells: readers.map(read => read(values, ordinal, budget)), masked: [...masked],
      groupKey: groups.map((f, i) => groupKeyOf(f, values, "groups." + i)) };
  } };
}
