import { DEFAULT_COLUMN_FORMATS } from "@starterkit/ui/lib/column-format";
import type { ReportSpec } from "./contracts/reports";
import type { DataField } from "./data-fields";
import { REPORT_LIMITS } from "./reports";

export type { ReportSpec } from "./contracts/reports";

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
