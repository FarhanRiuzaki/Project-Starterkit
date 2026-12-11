import { describe, expect, it } from "bun:test";
import { defaultReportSpec } from "@starterkit/shared/report-spec";
import { ReportSpecSchema } from "@starterkit/shared/contracts/reports";
import { withViews } from "@starterkit/shared/permissions";
import { spaceMembersDataset } from "../../../spaces";
import { datasetFor, registerReportDatasets } from "../../registry";

describe("report datasets and contracts", () => {
  it("registers the same definition idempotently and refuses substitution", () => {
    registerReportDatasets([spaceMembersDataset]);
    registerReportDatasets([spaceMembersDataset]);
    expect(datasetFor("spaces.members", 1)).toBe(spaceMembersDataset);
    expect(datasetFor("spaces.members", 9)).toBeUndefined();
    expect(() => registerReportDatasets([{ ...spaceMembersDataset }])).toThrow();
  });

  it("round trips explicit defaults, rejects an unknown spec version and enforces bounds", () => {
    const spec = defaultReportSpec(spaceMembersDataset);
    expect(spec).toMatchObject({ schemaVersion: 1, dataset: { key: "spaces.members", version: 1 },
      groups: [], filters: [], sections: { title: "", header: "", footer: "" }, totals: { summaryOnly: false, grandTotal: false, subtotals: false },
      output: { format: "csv", masking: "masked", filename: "{name}-{date}", encoding: "utf-8", quote: "minimal", textSeparator: "", delimiter: ",", lineEnding: "crlf" } });
    expect(spec.columns.map(c => c.content)).toEqual(["name", "username", "roleNames", "active"].map(ref => ({ kind: "field", ref, fallback: "" })));
    expect(ReportSpecSchema.parse(JSON.parse(JSON.stringify(spec)))).toEqual(spec);
    expect(ReportSpecSchema.safeParse({ ...spec, schemaVersion: 2 }).success).toBe(false);
    expect(ReportSpecSchema.safeParse({ ...spec, columns: Array(101).fill(spec.columns[0]) }).success).toBe(false);
    expect(ReportSpecSchema.safeParse({ ...spec, groups: Array(4).fill("name") }).success).toBe(false);
    expect(withViews<string>(["report.download_full"])).toEqual(new Set(["report.download_full", "report.view", "report.download"]));
  });
});
