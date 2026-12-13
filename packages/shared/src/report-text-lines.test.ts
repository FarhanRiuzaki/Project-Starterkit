import { expect, it } from "vitest";
import type { ReportLine } from "./contracts/reports";
import { defaultReportSpec } from "./report-spec";
import { reportTextLines } from "./report-text-lines";

it("formats the same physical rows for the preview and writer, including independent heading widths", () => {
  const spec = defaultReportSpec({ key: "module.rows", version: 1, fields: [
    { key: "amount", label: "Amount", type: "number", sensitive: false },
    { key: "note", label: "Note", type: "text", sensitive: false },
  ] });
  spec.columns[0]!.layout = { width: 5, align: "right", pad: "0", headerWidth: 6 };
  spec.columns[1]!.layout = { width: 1, align: "left", fit: true };
  spec.output.textSeparator = "|";
  const row: ReportLine = { kind: "detail", level: 0, label: "", cells: ["-12", "😀hello\nagain"], values: [-12, "😀hello\nagain"] };
  expect([...reportTextLines(spec, row)]).toEqual(["-0012|😀hello", "     |again"]);
  expect([...reportTextLines(spec, { ...row, kind: "header", label: "columns", cells: ["Amount","Note"] })]).toEqual(["Amount|Note"]);
});
