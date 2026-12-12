import { expect, it } from "vitest";
import { ReportDatasetDto, ReportSpecSchema } from "./contracts/reports";
import type { DataField } from "./data-fields";
import { defaultReportSpec } from "./report-spec";
import { REPORT_LIMITS } from "./reports";

it("round trips a default draft from a catalog wider than the output column limit", () => {
  const fields: DataField[] = Array.from({ length: REPORT_LIMITS.columns + 1 }, (_, i) => ({
    key: `field_${i}`, label: `Field ${i}`, type: "text", sensitive: false,
  }));
  const dataset = ReportDatasetDto.parse({ key: "wide", label: "Wide dataset", version: 1, module: "wide", sourceTable: null, references: [], fields });
  const spec = defaultReportSpec(dataset);
  expect(spec.columns).toHaveLength(REPORT_LIMITS.columns);
  expect(spec.columns.map(column => column.id)).toEqual(fields.slice(0, REPORT_LIMITS.columns).map(field => field.key));
  expect(ReportSpecSchema.parse(JSON.parse(JSON.stringify(spec)))).toEqual(spec);
  expect(dataset.fields).toEqual(fields);
});
