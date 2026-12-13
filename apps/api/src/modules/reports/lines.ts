import { APP_UTC_OFFSET_SEC } from "@starterkit/ui/lib/format";
import { sectionOn, type ReportSpec } from "@starterkit/shared/report-spec";
import { MASK } from "@starterkit/shared/audit";
import type { DataValue } from "@starterkit/shared/data-fields";
import type { ReportLine } from "@starterkit/shared/contracts/reports";
import { displayCell, fillReportTokens, type CompiledReport, type RenderedRow, type TokenContext } from "./cells";
import { headerBlock } from "./header-block";
import { ReportProblem } from "./fields";

type LineContext = TokenContext & { sample: boolean };
const textLine = (kind: "group" | "footer" | "header", text: string, label: string, level = 0): ReportLine =>
  ({ kind, level, label, values: [text], cells: [text] });

/** Bytewise ordering of the canonical scalar keys; staged SQL readers use COLLATE "C", then capture ordinal. */
export function compareGroups(a: RenderedRow, b: RenderedRow) {
  for (let i = 0; i < a.groupKey.length; i++) {
    const diff = Buffer.compare(Buffer.from(a.groupKey[i]!), Buffer.from(b.groupKey[i]!));
    if (diff) return diff;
  }
  return 0;
}

function aggregate(report: CompiledReport) {
  const state = report.spec.columns.map(() => ({ n: 0, result: 0 }));
  return {
    add(row: RenderedRow) {
      report.spec.columns.forEach((col, i) => {
        const v = row.cells[i];
        if (col.total === "none" || report.masked[i] || v == null || v === "") return;
        const s = state[i]!;
        if (col.total === "count") { s.n++; return; }
        if (typeof v !== "number") throw new ReportProblem(`columns.${i}.total`, "This total needs numeric values.");
        if (col.total === "min") s.result = s.n ? Math.min(s.result, v) : v;
        else if (col.total === "max") s.result = s.n ? Math.max(s.result, v) : v;
        else s.result += v;
        if (!Number.isFinite(s.result)) throw new ReportProblem(`columns.${i}.total`, "The numeric total exceeds the supported range.");
        s.n++;
      });
    },
    line(kind: "subtotal" | "total", level: number, sample: boolean): ReportLine {
      const values = report.spec.columns.map((c, i): DataValue => {
        if (c.total === "none") return null;
        if (report.masked[i]) return MASK;
        const s = state[i]!;
        if (c.total === "count") return s.n;
        if (!s.n && c.total !== "sum") return null;
        return c.total === "avg" ? s.result / s.n : s.result;
      });
      const cells = values.map((v, i) => {
        const c = report.spec.columns[i]!;
        if (c.total === "count") return String(v);
        return displayCell(v, c.format, c.total !== "none" && report.masked[i]!, `columns.${i}.format`);
      });
      const label = sample ? (kind === "subtotal" ? "Sample subtotal" : "Sample total") : (kind === "subtotal" ? "Subtotal" : "Total");
      return { kind, level, label, values, cells };
    },
  };
}

function highlight(rule: ReportSpec["columns"][number]["highlight"], value: DataValue) {
  if (!rule) return null;
  const text = String(value ?? "");
  const number = Number(text);
  switch (rule.when) {
    case "negative": return Number.isFinite(number) && number < 0 ? rule.style : null;
    case "not_zero": return Number.isFinite(number) && number !== 0 ? rule.style : null;
    case "empty": return text === "" ? rule.style : null;
    case "equals": return text === (rule.value ?? "") ? rule.style : null;
  }
}

/** Feed grouped rows in canonical group-key order. State is bounded by columns × (group levels + 1). */
export function reportLines(report: CompiledReport, context: LineContext, header = headerBlock(report)) {
  const { spec } = report;
  const includeTotals = sectionOn(spec, "totals");
  const hasHighlight = spec.columns.some(column => column.highlight);
  // A summary row is the group's data. The Totals switch controls supplementary subtotal/grand-total lines.
  const subtotals = spec.totals.summaryOnly || (includeTotals && spec.totals.subtotals);
  const grandTotal = (spec.totals.summaryOnly && !spec.groups.length) || (includeTotals && spec.totals.grandTotal);
  const total = aggregate(report), groups: ReturnType<typeof aggregate>[] = [];
  let previous: string[] = [];
  const section = (key: keyof typeof spec.sections, kind: "header" | "footer") => {
    const pattern = spec.sections[key];
    return sectionOn(spec, key) && pattern ? [textLine(kind, fillReportTokens(pattern, context, "sections." + key), key)] : [];
  };
  const close = (level: number) => {
    const lines: ReportLine[] = [];
    while (groups.length > level) {
      const g = groups.pop()!;
      if (subtotals) lines.push(g.line("subtotal", groups.length, context.sample));
    }
    return lines;
  };
  return {
    start(): ReportLine[] {
      const headings = spec.columns.map(c => c.header);
      const lines = [...section("title", "header"), ...section("header", "header"), ...header.lines(context)];
      if (sectionOn(spec, "columnHeaders")) lines.push({ kind: "header", level: 0, label: "columns", values: headings, cells: headings });
      return lines;
    },
    row(row: RenderedRow): ReportLine[] {
      const keys = row.groupKey;
      let same = 0;
      while (same < keys.length && keys[same] === previous[same]) same++;
      const lines = close(same);
      for (let i = same; i < keys.length; i++) {
        const value = JSON.parse(keys[i]!) as DataValue;
        const heading = report.groupHeadings[i]!;
        const text = value == null || value === "" ? "(empty)" : heading.dateFallback
          ? new Date(Date.parse(String(value)) + APP_UTC_OFFSET_SEC * 1000).toISOString().replace(/T00:00:00\.000Z$/, "").replace("T", " ").replace(/Z$/, "")
          : displayCell(value, heading.format, false, "groups." + i);
        lines.push(textLine("group", text, heading.label, i));
        groups.push(aggregate(report));
      }
      previous = keys;
      if (grandTotal) total.add(row);
      if (subtotals) for (const group of groups) group.add(row);
      if (!spec.totals.summaryOnly) {
        const cells: string[] = [];
        const values = row.cells.map((v, i) => {
          const col = spec.columns[i]!;
          if (!report.masked[i] && (v === null || v === "") && col.content.kind === "field" && col.content.fallback) {
            cells.push(col.content.fallback);
            return col.content.fallback;
          }
          cells.push(displayCell(v, col.format, report.masked[i]!, `columns.${i}.format`));
          return v;
        });
        // Compare the effective value before display formatting; a hidden value must never influence a style.
        const marks = hasHighlight ? values.map((value, i) =>
          report.masked[i] ? null : highlight(spec.columns[i]!.highlight, value)) : undefined;
        lines.push({ kind: "detail", level: keys.length, label: "", values, cells, ...(marks && { marks }) });
      }
      return lines;
    },
    finish(): ReportLine[] {
      const lines = close(0);
      if (grandTotal) lines.push(total.line("total", 0, context.sample));
      lines.push(...section("footer", "footer"));
      if (sectionOn(spec, "footer") && spec.footerOptions?.stamp) {
        const mode = spec.output.masking === "masked" ? "Masked data" : "Full data";
        lines.push(textLine("footer", `${context.sample ? "Sample" : "Active version"} · ${mode}`, "stamp"));
      }
      return lines;
    },
  };
}
