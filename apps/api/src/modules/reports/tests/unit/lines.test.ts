import { expect, it } from "bun:test";
import { MASK } from "@starterkit/shared/audit";
import { defaultReportSpec } from "@starterkit/shared/report-spec";
import { compileReport } from "../../cells";
import { reportLines } from "../../lines";
import { pdfRow } from "../../pdf-html";
import { auditSpec } from "../../rules";

it("marks effective detail values before display formatting and keeps masked fields and their formulas unmarked", () => {
  const fields = [
    { key: "amount", label: "Amount", type: "number", sensitive: false },
    { key: "code", label: "Code", type: "text", sensitive: false },
    { key: "note", label: "Note", type: "text", sensitive: false },
    { key: "secret", label: "Private", type: "text", sensitive: true },
  ] as const;
  const spec = defaultReportSpec({ key: "styles", version: 1, fields });
  const [amount, code, note, secret] = spec.columns;
  amount!.highlight = { when: "negative", style: "red" };
  code!.highlight = { when: "not_zero", style: "bold" };
  note!.highlight = { when: "empty", style: "bold" };
  secret!.highlight = { when: "equals", value: MASK, style: "red" };
  spec.columns.push(
    { ...secret!, id: "length", content: { kind: "formula", expression: "size(row.secret)" }, highlight: { when: "not_zero", style: "red" } },
    { ...note!, id: "fallback", content: { kind: "field", ref: "note", fallback: "Internal only" }, highlight: { when: "equals", value: "Internal only", style: "bold" } },
  );
  const row = (masking: "masked" | "full", amount: number, code: string) => {
    spec.output.masking = masking;
    const c = compileReport(spec, fields);
    if (!c.ok) throw new Error(JSON.stringify(c.problems));
    const engine = reportLines(c, { name: "", date: "2026-12-11", parameters: {}, sample: true });
    expect(engine.start()[0]?.marks).toBeUndefined();
    return engine.row(c.renderRow({ amount, code, note: null, secret: "private" }))[0]!;
  };
  const detail = row("masked", -1000, "12");
  expect(detail.cells).toEqual(["-1,000", "12", "", MASK, MASK, "Internal only"]);
  expect(detail.marks).toEqual(["red", "bold", "bold", null, null, "bold"]);
  expect(pdfRow(detail, spec)).toContain('<td class="red" style="text-align:left">-1,000</td>');
  expect(pdfRow(detail, spec)).toContain('<td class="bold" style="text-align:left">12</td>');
  expect(pdfRow(detail, spec)).toContain('<td style="text-align:left">' + MASK + '</td>');
  expect(row("full", 1, "0").marks).toEqual([null, null, "bold", null, "red", "bold"]);
  expect(row("full", 0, "abc").marks?.slice(0, 2)).toEqual([null, null]);
  const audited = auditSpec(spec);
  expect(audited.columns.at(-1)?.highlight).toEqual({ when: "equals", value: MASK, style: "bold" });
  expect(JSON.stringify(audited)).not.toContain("Internal only");
});

it("emits ordered sections, grouped detail, masked totals and formatted amounts for sample and summary output", () => {
  const dataset = { key: "fixtures", version: 1, fields: [
    { key: "team", label: "Team", type: "text", sensitive: false },
    { key: "amount", label: "Amount", type: "number", sensitive: false },
    { key: "hidden", label: "Private", type: "number", sensitive: true },
  ] } as const;
  const spec = defaultReportSpec(dataset);
  spec.groups = ["team"];
  spec.sections = { title: "{name}", header: "<b>Literal text</b>", footer: "{date}" };
  spec.totals = { grandTotal: true, subtotals: true, summaryOnly: false };
  spec.columns[1]!.total = "avg";
  spec.columns[2]!.total = "count";
  const context = { name: "Teams", date: "2026-12-11", sample: true, parameters: {} };
  for (const summaryOnly of [false, true]) {
    spec.totals.summaryOnly = summaryOnly;
    const c = compileReport(spec, dataset.fields);
    if (!c.ok) throw new Error(JSON.stringify(c.problems));
    const engine = reportLines(c, context);
    const lines = [...engine.start(),
      ...engine.row(c.renderRow({ team: "=text", amount: 1000, hidden: 444 })),
      ...engine.row(c.renderRow({ team: "=text", amount: 2000, hidden: null })), ...engine.finish()];
    expect(lines.map(l => l.kind)).toEqual(["header", "header", "header", "group", ...(summaryOnly ? [] : ["detail", "detail"] as const), "subtotal", "total", "footer"]);
    expect(lines.filter(l => l.kind === "header").map(l => l.cells)).toEqual([["Teams"], ["<b>Literal text</b>"], ["Team", "Amount", "Private"]]);
    expect(lines.find(l => l.kind === "subtotal")).toMatchObject({ label: "Sample subtotal", cells: ["", "1,500", MASK], values: [null, 1500, MASK] });
    expect(lines.find(l => l.kind === "total")?.label).toBe("Sample total");
    expect(lines.at(-1)?.cells).toEqual(["2026-12-11"]);
    expect(JSON.stringify(lines)).not.toContain("444");
    if (!summaryOnly) expect(lines.find(l => l.kind === "detail")?.cells).toEqual(["=text", "1,000", MASK]);
  }
});

it("displays a literal fallback on an empty numeric field and excludes the missing value from the average", () => {
  const fields = [{ key: "amount", label: "Amount", type: "number", sensitive: false }] as const;
  const spec = defaultReportSpec({ key: "demo", version: 1, fields });
  spec.columns[0]!.content = { kind: "field", ref: "amount", fallback: "N/A" };
  spec.columns[0]!.total = "avg";
  spec.totals.grandTotal = true;
  const c = compileReport(spec, fields);
  if (!c.ok) throw new Error(JSON.stringify(c.problems));
  const engine = reportLines(c, { name: "Report", date: "2026-12-11", parameters: {}, sample: false });
  expect(engine.row(c.renderRow({ amount: null }))).toMatchObject([{ kind: "detail", values: ["N/A"], cells: ["N/A"] }]);
  engine.row(c.renderRow({ amount: 42 }));
  expect(engine.finish()).toMatchObject([{ kind: "total", values: [42], cells: ["42"] }]);
});

it("closes only the changed group levels and keeps each subtotal scoped to its members", () => {
  const fields = ["a", "b", "c"].map(key => ({ key, label: key, type: "text" as const, sensitive: false }));
  const spec = defaultReportSpec({ key: "groups", version: 1, fields });
  spec.groups = ["a", "b", "c"];
  spec.columns[0]!.total = "count";
  spec.totals = { summaryOnly: true, subtotals: true, grandTotal: true };
  const c = compileReport(spec, fields);
  if (!c.ok) throw new Error(JSON.stringify(c.problems));
  const engine = reportLines(c, { name: "", date: "2026-12-11", parameters: {}, sample: false });
  const rows = [["x", "y", "1"], ["x", "y", "2"], ["x", "z", "3"], ["y", "z", "4"]] as const;
  const lines = [...rows.flatMap(([a, b, group]) => engine.row(c.renderRow({ a, b, c: group }))), ...engine.finish()];
  expect(lines.filter(l => l.kind === "subtotal").map(l => [l.level, l.values[0]])).toEqual([
    [2, 1], [2, 1], [1, 2], [2, 1], [1, 1], [0, 3], [2, 1], [1, 1], [0, 1],
  ]);
  expect(lines.at(-1)).toMatchObject({ kind: "total", values: [4, null, null] });
});

it("groups calendar days and equivalent instants at application midnight with one subtotal", () => {
  const fields = [{ key: "when", label: "Day", type: "date", sensitive: false }] as const;
  const spec = defaultReportSpec({ key: "days", version: 1, fields });
  spec.groups = ["when"];
  spec.filters = [{ field: "when", op: "is", values: ["2026-12-12"] }];
  spec.columns[0]!.total = "count";
  spec.totals.subtotals = true;
  const c = compileReport(spec, fields);
  if (!c.ok) throw new Error(JSON.stringify(c.problems));
  const engine = reportLines(c, { name: "Day", date: "2026-12-12", parameters: {}, sample: false });
  const raw = ["2026-12-12", "2026-12-11T17:00:00Z", "2026-12-12T00:00:00+07:00", "2026-12-12T00:00:01+07:00"];
  const matching = raw.map(when => ({ when })).filter(c.matches);
  expect(matching).toHaveLength(3);
  const result = [...matching.flatMap(v => engine.row(c.renderRow(v))), ...engine.finish()];
  expect(result.filter(l => l.kind === "group").map(l => l.cells)).toEqual([["12 Dec 2026"]]);
  expect(result.filter(l => l.kind === "subtotal").map(l => l.values)).toEqual([[3]]);
  expect(c.renderRow({ when: raw[3]! }).groupKey).not.toEqual(c.renderRow(matching[0]!).groupKey);
});

it("keeps date group keys displayable when app midnight falls before UTC year zero", () => {
  const fields = [{ key: "day", label: "Day", type: "date", sensitive: false }] as const;
  const spec = defaultReportSpec({ key: "dates", version: 1, fields });
  spec.groups = ["day"];
  spec.columns[0]!.format = { kind: "date", pattern: "yyyy-MM-dd" };
  const c = compileReport(spec, fields);
  if (!c.ok) throw new Error(JSON.stringify(c.problems));
  const midnight = c.renderRow({ day: "0000-01-01" });
  expect(midnight.groupKey).toEqual(c.renderRow({ day: "0000-01-01T00:00:00+07:00" }).groupKey);
  const engine = reportLines(c, { name: "", date: "2026-12-11", parameters: {}, sample: false });
  expect(engine.row(midnight)[0]?.cells).toEqual(["0000-01-01"]);
});

for (const withDateColumn of [false, true]) {
  const design = withDateColumn ? "text-format date column" : "grouped-only date field";
  it(`shows the app-local calendar day for a ${design}`, () => {
    const fields = [
      { key: "day", label: "Day", type: "date", sensitive: false },
      { key: "name", label: "Name", type: "text", sensitive: false },
    ] as const;
    const spec = defaultReportSpec({ key: "days", version: 1, fields });
    spec.groups = ["day"];
    spec.totals.subtotals = true;
    spec.columns[1]!.total = "count";
    if (withDateColumn) spec.columns[0]!.format = { kind: "text", case: "as_is" };
    else spec.columns.shift();
    const c = compileReport(spec, fields);
    if (!c.ok) throw new Error(JSON.stringify(c.problems));
    const engine = reportLines(c, { name: "Days", date: "2026-12-12", parameters: {}, sample: true });
    const days = ["2026-12-11T17:00:00Z", "2026-12-12", "2026-12-13"];
    const lines = [...days.flatMap(day => engine.row(c.renderRow({ day, name: "One" }))), ...engine.finish()];
    expect(lines.filter(l => l.kind === "group").map(l => l.cells)).toEqual([["2026-12-12"], ["2026-12-13"]]);
    expect(lines.filter(l => l.kind === "subtotal").map(l => l.values.at(-1))).toEqual([2, 1]);
    if (withDateColumn) expect(lines.filter(l => l.kind === "detail").map(l => l.cells[0])).toEqual(days);
  });
}

for (const selected of [false, true]) it(`distinguishes fallback date instants in summary output (selected: ${selected})`, () => {
  const fields = [
    { key: "day", label: "Day", type: "date", sensitive: false },
    { key: "name", label: "Name", type: "text", sensitive: false },
  ] as const;
  const spec = defaultReportSpec({ key: "days", version: 1, fields });
  spec.groups = ["day"];
  spec.totals.summaryOnly = true;
  spec.columns[1]!.total = "count";
  if (selected) spec.columns[0]!.format = { kind: "text", case: "as_is" };
  else spec.columns.shift();
  const c = compileReport(spec, fields);
  if (!c.ok) throw new Error(JSON.stringify(c.problems));
  const engine = reportLines(c, { name: "Days", date: "2026-12-12", parameters: {}, sample: false });
  const dates = ["2026-12-12", "2026-12-11T17:00:00Z", "2026-12-12T00:00:00.001Z", "2026-12-12T00:00:00.002Z"];
  const lines = [...dates.flatMap(day => engine.row(c.renderRow({ day, name: "One" }))), ...engine.finish()];
  expect(lines.filter(l => l.kind === "group").map(l => l.cells)).toEqual([
    ["2026-12-12"], ["2026-12-12 07:00:00.001"], ["2026-12-12 07:00:00.002"],
  ]);
  expect(lines.filter(l => l.kind === "subtotal").map(l => l.values.at(-1))).toEqual([2, 1, 1]);
  expect(lines.filter(l => l.kind === "detail")).toEqual([]);
});
