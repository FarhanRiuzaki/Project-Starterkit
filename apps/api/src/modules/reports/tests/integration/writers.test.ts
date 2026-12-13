import { expect, it } from "bun:test";
import { join } from "node:path";
import type { ReportPreviewDto, ReportVersionDto } from "@starterkit/shared/contracts/reports";
import { call } from "../../../../../test/helpers/app";
import { db } from "../../../../kernel/db";
import { makeReport } from "../../make";
import { fileFixture } from "./file-fixture";

const py = (program: string, path: string) => {
  const p = Bun.spawnSync(["python3", "-c", program, path]);
  if (p.exitCode !== 0) throw new Error(p.stderr.toString());
  return p.stdout.toString();
};
for (const format of ["csv", "txt", "xlsx", "pdf"] as const) it("reads a real " + format + " with an independent parser and preserves canonical group totals", async () => {
  const fields = [{ key: "day", label: "Day", type: "date", sensitive: false }, { key: "note", label: "Note", type: "text", sensitive: false }] as const;
  const days = ["2026-12-12T08:00:00Z", "2026-12-12T00:00:00Z", "2026-12-12T07:00:00+07:00"];
  const f = await fileFixture({ fields, read: async () => ({ rows: days.map((day, i) => ({ id: String(i), values: { day, note: "=2+3" } })), next: null }) });
  try {
    f.spec.groups = ["day"]; f.spec.columns[0]!.content = { kind: "rownum" };
    f.spec.columns[0]!.format = { kind: "text", case: "as_is" }; f.spec.columns[0]!.total = "count";
    f.spec.columns[0]!.highlight = { when: "equals", value: "2", style: "red" };
    f.spec.columns[1]!.highlight = { when: "equals", value: "=2+3", style: "bold" };
    f.spec.columns.forEach(c => { c.layout.width = 14; });
    f.spec.sections.title = "<b>Roster</b>"; f.spec.output.format = format; f.spec.output.delimiter = ";";
    f.spec.output.quote = "always"; f.spec.output.encoding = "utf-8-bom"; f.spec.output.textSeparator = "|";
    f.spec.sections.footer = "Hidden token {param.optional}";
    f.spec.sectionVisibility = { footer: false };
    if (format === "pdf") {
      f.spec.sections.footer = "";
      f.spec.sectionVisibility.footer = true;
      f.spec.footerOptions = { stamp: true, pageNumbers: true };
    }
    f.spec.totals = { subtotals: true, grandTotal: true, summaryOnly: false };
    await f.activate();
    const { id } = await (await f.request()).json() as { id: string };
    await makeReport(db, { spaceId: f.spaceId, fileId: id });
    const response = await call("GET", f.base + "/files/" + id + "/download", { token: f.token });
    expect(response.status).toBe(200);
    const path = join(f.root, "readback." + format);
    await Bun.write(path, await response.arrayBuffer());
    if (format === "csv") {
      const data = JSON.parse(py('import csv,json,sys\nwith open(sys.argv[1], encoding="utf-8-sig", newline="") as f: print(json.dumps(list(csv.reader(f,delimiter=";"))))', path));
      expect(data).toEqual([["<b>Roster</b>"], ["Day","Note"], ["2026-12-12 07:00:00.000"], ["2","'=2+3"], ["3","'=2+3"], ["Subtotal","2",""],
        ["2026-12-12 15:00:00.000"], ["1","'=2+3"], ["Subtotal","1",""], ["Total","3",""]]);
    } else if (format === "xlsx") {
      const content = py('import json,sys,zipfile,xml.etree.ElementTree as E\nwith zipfile.ZipFile(sys.argv[1]) as z:\n assert z.testzip() is None and "xl/sharedStrings.xml" not in z.namelist()\n root=E.fromstring(z.read("xl/worksheets/sheet1.xml"))\n assert not root.findall(".//{*}f")\n print(json.dumps([[(c.get("t","n"), "".join(c.itertext())) for c in r] for r in root.findall(".//{*}row")]))', path);
      const cells = JSON.parse(content);
      expect(cells[3]).toEqual([["n","2"],["str","=2+3"]]);
      const fonts = py(`import json,sys,zipfile,xml.etree.ElementTree as E
with zipfile.ZipFile(sys.argv[1]) as z:
 sheet=E.fromstring(z.read("xl/worksheets/sheet1.xml"))
 styles=E.fromstring(z.read("xl/styles.xml"))
 def style_at(ref):
  cell=sheet.find(".//{*}c[@r='%s']" % ref)
  style=styles.find("{*}cellXfs")[int(cell.get("s", "0"))]
  font=styles.find("{*}fonts")[int(style.get("fontId", "0"))]
  color=font.find("{*}color")
  return [font.find("{*}b") is not None, color.get("rgb") if color is not None else None]
 print(json.dumps([style_at(ref) for ref in ("A4","B4","A5")]))`, path);
      expect(JSON.parse(fonts)).toEqual([[true, "FFC8262F"], [true, null], [false, null]]);
      expect(cells.filter((r: string[][]) => r[0]?.[1]?.startsWith("2026-12-12")).map((r: string[][]) => r[0]![1])).toEqual(["2026-12-12 07:00:00.000", "2026-12-12 15:00:00.000"]);
      expect(cells.filter((r: string[][]) => r[0]?.[1] === "Subtotal")).toHaveLength(2);
    } else if (format === "txt") {
      const lines = py('import sys,json\nprint(json.dumps(open(sys.argv[1],encoding="utf-8-sig").read().splitlines()))', path);
      const data = JSON.parse(lines) as string[];
      expect(data[3]).toBe("2             |=2+3          ");
      expect(data.filter(s => s.startsWith("2026-12-12"))).toEqual(["2026-12-12 07:00:00.000", "2026-12-12 15:00:00.000"]);
      expect(data.filter(s => s === "Subtotal")).toHaveLength(2);
    } else {
      const args = Bun.which("pdftotext") ? ["pdftotext", "-layout", path, "-"] : ["swift", "-e",
        'import PDFKit; print(PDFDocument(url: URL(fileURLWithPath: CommandLine.arguments[1]))!.string!)', path];
      const proc = Bun.spawn(args, { stdout: "pipe", stderr: "pipe" });
      const [content, errors, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
      if (code) throw new Error(errors);
      expect(content).toContain("<b>Roster</b>"); expect(content).toContain("=2+3");
      expect(content).toContain("2026-12-12 07:00:00.000");
      expect(content).toContain("2026-12-12 15:00:00.000");
      expect(content.match(/Subtotal/g)).toHaveLength(2);
      expect(content).toMatch(/Active version\s*·\s*Masked data/);
      expect(content).toMatch(/Page\s+1\s+of\s+1/);
    }
  } finally { await f.cleanup(); }
}, 60_000);

it("persists section switches and writes only the masked detail cells shown by the saved preview", async () => {
  const f = await fileFixture({ read: async () => ({ rows: [{ id: "one", values: {
    name: "=2+3", username: "private-login", active: true, roleNames: "Viewer",
  } }], next: null }) });
  try {
    f.spec.sections = { title: "{param.private}", header: "Hidden header", footer: "Hidden footer" };
    f.spec.columns[0]!.total = "count";
    f.spec.columns[0]!.highlight = { when: "equals", value: "=2+3", style: "red" };
    f.spec.columns[1]!.highlight = { when: "equals", value: "••••", style: "bold" };
    f.spec.totals.grandTotal = true;
    f.spec.sectionVisibility = { title: false, header: false, footer: false, totals: false, columnHeaders: false };
    await f.activate();
    const stored = await (await call("GET", f.versionRoute, { token: f.token })).json() as ReportVersionDto;
    expect(stored.spec.sectionVisibility).toEqual(f.spec.sectionVisibility);
    expect(stored.spec.sections).toEqual(f.spec.sections);
    const preview = await (await call("POST", f.versionRoute + "/preview", { token: f.token, body: {} })).json() as ReportPreviewDto;
    expect(preview.problems).toEqual([]);
    expect(preview.lines.map(l => [l.kind, ...l.cells])).toEqual([["detail", "=2+3", "••••", "Viewer", "true"]]);
    expect(preview.lines[0]?.marks).toEqual(["red", null, null, null]);
    const { id } = await (await f.request()).json() as { id: string };
    await makeReport(db, { spaceId: f.spaceId, fileId: id });
    const response = await call("GET", f.base + "/files/" + id + "/download", { token: f.token });
    expect(response.status).toBe(200);
    expect((await response.text()).trimEnd()).toBe("'=2+3,••••,Viewer,true");
  } finally { await f.cleanup(); }
});

it("uses only matched records for header values and masks header-only fields in preview and paged exports", async () => {
  const fields = [
    { key: "team", label: "Team", type: "text", sensitive: false },
    { key: "amount", label: "Amount", type: "number", sensitive: false },
    { key: "private", label: "Private", type: "number", sensitive: true },
  ] as const;
  const f = await fileFixture({ fields, read: async (_tx, _scope, _boundary, cursor) => ({
    rows: (cursor ? [5] : [99, 2, 3]).map(amount => ({ id: String(amount), values: { team: amount === 99 ? "skip" : "West", amount, private: 87654 } })),
    next: cursor ? null : "next",
  }) });
  try {
    f.spec.columns = [f.spec.columns[0]!];
    f.spec.filters = [{ field: "team", op: "is", values: ["West"] }];
    f.spec.headerRows = [
      { label: "=period", value: { kind: "text", text: "{param.period}" } },
      { label: "Rows", value: { kind: "count" } },
      { label: "First", value: { kind: "field", ref: "amount" } },
      { label: "Sum", value: { kind: "sum", ref: "amount" } },
      { label: "Private first", value: { kind: "field", ref: "private" } },
      { label: "Private sum", value: { kind: "sum", ref: "private" } },
    ];
    f.spec.footerOptions = { stamp: true };
    await f.activate();
    const parameters = { period: "@FY" };
    const preview = await (await call("POST", f.versionRoute + "/preview", { token: f.token, body: { parameters } })).json() as ReportPreviewDto;
    expect(preview.problems).toEqual([]);
    expect(preview.lines.filter(line => line.label === "headerRow").map(l => l.cells)).toEqual([
      ["=period", "@FY"], ["Rows", "2"], ["First", "2"], ["Sum", "5.00"], ["Private first", "••••"], ["Private sum", "••••"],
    ]);
    expect(preview.lines.at(-1)?.cells).toEqual(["Sample · Masked data"]);
    expect(JSON.stringify(preview)).not.toContain("87654");
    const { id } = await (await f.request({ ...f.input, parameters })).json() as { id: string };
    await makeReport(db, { spaceId: f.spaceId, fileId: id });
    const file = await call("GET", f.base + "/files/" + id + "/download", { token: f.token });
    expect(file.status).toBe(200);
    expect((await file.text()).trimEnd().split("\r\n")).toEqual([
      "'=period,'@FY", "Rows,3", "First,2", "Sum,10.00", "Private first,••••", "Private sum,••••", "Team", "West", "West", "West", "Active version · Masked data",
    ]);
  } finally { await f.cleanup(); }
});
