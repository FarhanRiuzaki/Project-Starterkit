import { DEFAULT_COLUMN_FORMATS } from "@starterkit/ui/lib/column-format";
import type { ReportSpec } from "./contracts/reports";
import type { DataField } from "./data-fields";
import { REPORT_LIMITS } from "./reports";

export type { ReportSpec } from "./contracts/reports";

export const REPORT_TEXT_SECTIONS = ["title", "header", "footer"] as const;
export type ReportTextSection = typeof REPORT_TEXT_SECTIONS[number];
export const REPORT_SECTIONS = ["title", "header", "columnHeaders", "totals", "footer"] as const;
export type ReportSectionKey = typeof REPORT_SECTIONS[number];

/** Designs created before the visibility switches infer inclusion from their original contents. */
export function sectionOn(spec: ReportSpec, key: ReportSectionKey): boolean {
  const override = spec.sectionVisibility?.[key];
  if (override !== undefined) return override;
  if (key === "columnHeaders") return true;
  if (key === "totals") return spec.totals.subtotals || spec.totals.grandTotal;
  if (key === "header" && spec.headerRows?.length) return true;
  if (key === "footer" && (spec.footerOptions?.stamp || spec.footerOptions?.pageNumbers)) return true;
  return spec.sections[key] !== "";
}

/** Token patterns used by preview, file generation and parameter entry. */
export function reportPatterns(spec: ReportSpec): { path: string; pattern: string }[] {
  const patterns = REPORT_TEXT_SECTIONS.filter(key => sectionOn(spec, key))
    .map(key => ({ path: `sections.${key}`, pattern: spec.sections[key] }));
  if (sectionOn(spec, "header")) spec.headerRows?.forEach(({ value }, index) => {
    if (value.kind === "text") patterns.push({ path: `headerRows.${index}.value.text`, pattern: value.text });
  });
  return patterns;
}

/** Select initial columns in catalog order, up to the report column limit. */
export function defaultReportSpec(dataset: { key: string; version: number; fields?: readonly DataField[] }): ReportSpec {
  return {
    schemaVersion: 1, dataset: { key: dataset.key, version: dataset.version },
    columns: (dataset.fields ?? []).slice(0, REPORT_LIMITS.columns).map((f) => ({
      id: f.key, header: f.label, content: { kind: "field", ref: f.key, fallback: "" },
      format: { ...DEFAULT_COLUMN_FORMATS[f.type === "boolean" ? "text" : f.type] },
      layout: { align: "left", width: 20 }, total: "none",
    })),
    filters: [], groups: [], sections: { title: "", header: "", footer: "" },
    totals: { subtotals: false, grandTotal: false, summaryOnly: false },
    output: { format: "csv", filename: "{name}-{date}", masking: "masked", delimiter: ",", quote: "minimal",
      encoding: "utf-8", lineEnding: "crlf", textSeparator: "" },
  };
}
