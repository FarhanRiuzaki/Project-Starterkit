import type { ReportLine } from "@starterkit/shared/contracts/reports";
import type { ReportSpec } from "@starterkit/shared/report-spec";
import { REPORT_RED } from "./writer";

export const escapeHtml = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
export function pdfHead(spec: ReportSpec) {
  const width = spec.columns.reduce((sum, column) => sum + column.layout.width, 0);
  return '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'">' +
  '<style>@page{size:A4 landscape;margin:12mm}body{font:10pt sans-serif}table{border-collapse:collapse;table-layout:fixed;width:100%}td{padding:3px;vertical-align:top;overflow-wrap:anywhere;white-space:pre-wrap}tr{break-inside:avoid}.red{color:#' + REPORT_RED + ';font-weight:600}.bold,.header,.total,.subtotal,.group{font-weight:bold}</style><table><colgroup>' +
  spec.columns.map(c => '<col style="width:' + (100 * c.layout.width / width) + '%">').join("") + '</colgroup>';
}
export function pdfRow(line: ReportLine, spec: ReportSpec) {
  const section = (value: string) => '<tr class="' + line.kind + '"><td colspan="' + spec.columns.length + '">' + escapeHtml(value) + '</td></tr>';
  if (line.kind === "group" || line.kind === "footer" || (line.kind === "header" && line.label !== "columns")) return section(line.cells.join(" "));
  const label = line.kind === "total" || line.kind === "subtotal" ? section(line.label) : "";
  return label + '<tr class="' + line.kind + '">' + line.cells.map((text, i) => {
    const mark = line.marks?.[i];
    const className = mark === "red" || mark === "bold" ? ' class="' + mark + '"' : "";
    return '<td' + className + ' style="text-align:' + spec.columns[i]!.layout.align + '">' + escapeHtml(text) + '</td>';
  }).join("") + '</tr>';
}
