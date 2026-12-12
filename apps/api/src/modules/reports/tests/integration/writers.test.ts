import { expect, it } from "bun:test";
import { join } from "node:path";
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
    f.spec.columns.forEach(c => { c.layout.width = 14; });
    f.spec.sections.title = "<b>Roster</b>"; f.spec.output.format = format; f.spec.output.delimiter = ";";
    f.spec.output.quote = "always"; f.spec.output.encoding = "utf-8-bom"; f.spec.output.textSeparator = "|";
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
    }
  } finally { await f.cleanup(); }
}, 60_000);
