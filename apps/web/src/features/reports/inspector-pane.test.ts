import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { defaultReportSpec } from "@starterkit/shared/report-spec";
import { InspectorPane } from "./inspector-pane";

const spec = defaultReportSpec({ key: "spaces.members", version: 1, fields: [{ key: "name", label: "Name", type: "text", sensitive: false }] });
it.each(["csv", "txt", "xlsx", "pdf"] as const)("explains layout for %s without changing saved settings", format => {
  const column = { ...spec.columns[0]!, layout: { align: "right" as const, width: 42 } };
  const html = renderToStaticMarkup(createElement(InspectorPane, { column, format, fields: [], change: () => { throw new Error("unexpected edit"); }, duplicate: () => {}, remove: () => {}, atLimit: false, problems: {} }));
  if (format === "csv") {
    expect(html).toContain("CSV has no column width or alignment");
    expect(html).not.toContain("Alignment</label>");
    expect(html).not.toContain('value="42"');
  } else {
    expect(html).toContain({ txt: "Character width", xlsx: "Spreadsheet width", pdf: "Relative width" }[format]);
    expect(html).toContain('value="42"');
  }
  expect(column.layout).toEqual({ align: "right", width: 42 });
});
