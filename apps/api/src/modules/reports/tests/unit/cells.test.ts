import { expect, it } from "bun:test";
import { MASK } from "@starterkit/shared/audit";
import { defaultReportSpec } from "@starterkit/shared/report-spec";
import type { DataField } from "@starterkit/shared/data-fields";
import { compileReport } from "../../cells";

const fields: DataField[] = [
  { key: "amount", label: "Amount", type: "number", sensitive: false },
  { key: "secret", label: "Private", type: "text", sensitive: true },
  { key: "day", label: "Day", type: "date", sensitive: false },
];
const specOf = () => defaultReportSpec({ key: "testing", version: 1, fields });
it("masks all derived output before evaluating it and parses dates and numbers strictly", () => {
  const spec = specOf();
  spec.columns[1]!.content = { kind: "formula", expression: 'size(row.secret)' };
  const c = compileReport(spec, fields);
  if (!c.ok) throw new Error(JSON.stringify(c.problems));
  expect([...c.refs].sort()).toEqual(["amount", "day", "secret"]);
  expect(c.renderRow({ amount: "12.5", day: "2024-02-29", secret: "don't expose" })).toEqual({
    cells: [12.5, MASK, "2024-02-29"], masked: [false, true, false], groupKey: [],
  });
  for (const values of [{ day: "2024-02-30", amount: 1 }, { day: "2024-02-29", amount: "4x" }]) {
    expect(() => c.renderRow(values)).toThrow();
  }
});
it("refuses inference in masked filters/groups, unknown tokens and unavailable references at their paths", () => {
  const spec = specOf();
  spec.groups = ["secret"];
  spec.filters = [{ field: "secret", op: "empty", values: [] }];
  spec.sections.title = "{row.secret}";
  spec.columns[0]!.content = { kind: "field", ref: "absent", fallback: "" };
  const c = compileReport(spec, fields);
  if (c.ok) throw new Error("Expected design problems");
  expect(c.problems.map(p => p.path)).toEqual(expect.arrayContaining(["groups.0", "filters.0.field", "sections.title", "columns.0.content.ref"]));
});
it("compares numeric filters as numbers, supports nulls, and distinguishes blank strings in group keys", () => {
  const spec = specOf();
  spec.output.masking = "full";
  spec.groups = ["secret"];
  spec.filters = [{ field: "amount", op: "gt", values: ["9"] }];
  const c = compileReport(spec, fields);
  if (!c.ok) throw new Error(JSON.stringify(c.problems));
  expect(c.matches({ amount: "10" })).toBe(true);
  expect(c.matches({ amount: null })).toBe(false);
  expect(c.renderRow({ amount: 10, day: null, secret: "" }).groupKey)
    .not.toEqual(c.renderRow({ amount: 10, day: null, secret: null }).groupKey);
});

it("charges all 100 columns to one 10,000-step budget per row", () => {
  const spec = specOf();
  spec.output.masking = "full";
  spec.columns = Array.from({ length: 100 }, (_, i) => ({ ...spec.columns[0]!, id: String(i),
    content: { kind: "formula", expression: "size(row.secret)" } }));
  const c = compileReport(spec, fields);
  if (!c.ok) throw new Error(JSON.stringify(c.problems));
  expect(c.renderRow({ secret: "a" }).cells).toEqual(Array(100).fill(1));
  expect(() => c.renderRow({ secret: "a".repeat(60) })).toThrow(/row budget/);
  expect(c.renderRow({ secret: "b" }).cells[99]).toBe(1);
});

it("rejects impossible column formats using declared field and inferred formula types", () => {
  const spec = specOf();
  spec.columns[0]!.format = { kind: "date", pattern: "yyyy-MM-dd" };
  spec.columns[1]!.content = { kind: "formula", expression: "row.amount > 0.0" };
  spec.columns[1]!.format = spec.columns[0]!.format;
  spec.columns[2]!.format = specOf().columns[0]!.format;
  const result = compileReport(spec, fields);
  if (result.ok) throw new Error("Unexpectedly accepted incompatible column formats");
  expect(result.problems.map(p => p.path)).toEqual(["columns.0.format", "columns.1.format", "columns.2.format"]);
});
