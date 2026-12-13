import { describe, expect, it } from "vitest";
import { defaultReportSpec } from "@starterkit/shared/report-spec";
import { REPORT_LIMITS } from "@starterkit/shared/reports";
import { applyDrop, placement, type DragItem } from "./drop-model";

const fields = [
  { key: "name", label: "Name", type: "text", sensitive: false },
  { key: "sum", label: "Amount", type: "number", sensitive: false },
  { key: "date", label: "Date", type: "date", sensitive: false },
] as const;
const catalog = [...fields];
const spec = defaultReportSpec({ key: "test.rows", version: 1, fields });
const field: DragItem = { kind: "field", ref: "date", label: "Date" };
const column: DragItem = { kind: "column", id: "name", label: "Name" };

describe("report header drops", () => {
  it("reserves the middle for replacing fields, and moves columns or custom content on either side", () => {
    const rect = { left: 100, width: 100 };
    expect([125, 150, 175].map(x => placement(x, rect, "field"))).toEqual(["before", "replace", "after"]);
    for (const kind of ["column", "special"] as const) {
      expect([125, 150, 175].map(x => placement(x, rect, kind))).toEqual(["before", "after", "after"]);
    }
  });
  it("inserts beside a header or at the end and selects the newly added column", () => {
    for (const [at, index] of [["before", 1], ["after", 2]] as const) {
      const result = applyDrop(spec, catalog, field, { kind: "column", id: "sum", at });
      expect(result.spec.columns[index]).toMatchObject({ id: result.selected, content: { ref: "date" } });
      expect(result.spec.columns.filter(c => c.id !== result.selected)).toEqual(spec.columns);
    }
    const special = applyDrop(spec, catalog, { kind: "special", special: "formula", label: "Formula" }, { kind: "end" });
    expect(special.spec.columns.at(-1)).toMatchObject({ id: special.selected, content: { kind: "formula" } });
  });
  it("retains a replaced column's layout and highlight while removing incompatible numeric totals", () => {
    const layout = { align: "center", width: 33, headerWidth: 28, pad: "0", fit: true } as const;
    const highlight = { when: "empty", style: "bold" } as const;
    const columns = spec.columns.map(c => c.id === "sum" ? { ...c, total: "avg" as const, layout, highlight } : c);
    const result = applyDrop({ ...spec, columns }, catalog, field, { kind: "column", id: "sum", at: "replace" });
    expect(result.spec.columns).toHaveLength(3);
    expect(result.selected).toBe("sum");
    expect(result.spec.columns[1]).toMatchObject({ id: "sum", format: { kind: "date" }, header: "Date", layout: { ...layout, align: "left" }, highlight, total: "none" });
    expect(columns[1]!.total).toBe("avg");
  });
  it("moves a column between neighbors without duplicating its contents or saving a redundant move", () => {
    expect(applyDrop(spec, catalog, column, { kind: "column", id: "sum", at: "after" }).spec.columns.map(c => c.id)).toEqual(["sum", "name", "date"]);
    expect(applyDrop(spec, catalog, column, { kind: "column", id: "sum", at: "before" }).spec).toBe(spec);
    expect(applyDrop(spec, catalog, column, { kind: "end" }).spec.columns.map(c => c.id)).toEqual(["sum", "date", "name"]);
  });
  it("groups only available dataset fields and honors both limits", () => {
    const grouped = applyDrop(spec, catalog, field, { kind: "group" }).spec;
    expect(grouped.groups).toEqual(["date"]);
    expect(applyDrop(grouped, catalog, field, { kind: "group" }).spec).toBe(grouped);
    expect(applyDrop(spec, catalog, column, { kind: "group" }).spec).toBe(spec);
    expect(applyDrop(spec, [], field, { kind: "end" }).spec).toBe(spec);
    const full = { ...spec, columns: Array.from({ length: REPORT_LIMITS.columns }, (_, i) => ({ ...spec.columns[0]!, id: String(i) })) };
    expect(applyDrop(full, catalog, field, { kind: "end" }).spec).toBe(full);
    expect(applyDrop(full, catalog, field, { kind: "column", id: "1", at: "replace" }).spec.columns[1]?.header).toBe("Date");
  });
});
