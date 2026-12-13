import { MASK } from "@starterkit/shared/audit";
import type { ReportLine } from "@starterkit/shared/contracts/reports";
import type { DataValue } from "@starterkit/shared/data-fields";
import { sectionOn } from "@starterkit/shared/report-spec";
import { DEFAULT_COLUMN_FORMATS } from "@starterkit/ui/lib/column-format";
import { displayCell, fillReportTokens, type CompiledReport, type TokenContext } from "./cells";
import { fieldValue, ReportProblem, type Values } from "./fields";

/** One bounded accumulator per header line, fed by the accepted provider rows before grouping. */
export function headerBlock(report: CompiledReport) {
  const rows = sectionOn(report.spec, "header") ? report.spec.headerRows ?? [] : [];
  let count = 0;
  const entries = rows.map(({ value }, index) => {
    const field = (value.kind === "sum" || value.kind === "field") ? report.headerFields.get(value.ref) : undefined;
    const column = field && report.spec.columns.find(c => c.content.kind === "field" && c.content.ref === field.key && c.format.kind === "number");
    const format = column?.format ?? { ...DEFAULT_COLUMN_FORMATS.number, decimals: 2, thousands: "none" as const };
    return { field, masked: report.spec.output.masking === "masked" && field?.sensitive,
      path: `headerRows.${index}.value`, value, format, first: null as DataValue, sum: 0 };
  });
  return {
    accept(values: Values) {
      count++;
      for (const item of entries) {
        if (!item.field || item.masked) continue;
        if (item.value.kind === "field" && count === 1) item.first = fieldValue(item.field, values, item.path);
        if (item.value.kind === "sum") {
          const n = fieldValue(item.field, values, item.path);
          if (typeof n === "number") item.sum += n;
          if (!Number.isFinite(item.sum)) throw new ReportProblem(item.path, "The numeric sum exceeds the supported range.");
        }
      }
    },
    lines(context: TokenContext): ReportLine[] {
      return entries.map((item, index) => {
        const { label } = rows[index]!;
        let value: DataValue;
        if (item.masked) value = MASK;
        else if (item.value.kind === "text") value = fillReportTokens(item.value.text, context, item.path + ".text");
        else if (item.value.kind === "count") value = count;
        else if (item.value.kind === "sum") value = item.sum;
        else value = item.first;
        const text = !item.masked && item.value.kind === "sum" ? displayCell(value, item.format, false, item.path) : String(value ?? "");
        return { kind: "header", label: "headerRow", level: 0, cells: [label, text], values: [label, value] };
      });
    },
  };
}
