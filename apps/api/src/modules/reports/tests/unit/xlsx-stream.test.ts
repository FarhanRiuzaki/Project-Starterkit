import { expect, it } from "bun:test";
import { createHash, randomBytes } from "node:crypto";
import { Writable } from "node:stream";
import { defaultReportSpec } from "@starterkit/shared/report-spec";
import type { ReportLine } from "@starterkit/shared/contracts/reports";
import { writeXlsx } from "../../write-xlsx";

const spec = defaultReportSpec({ key: "fixture", version: 1, fields: Array.from({ length: 12 }, (_, i) => ({ key: "f" + i, label: "Field " + i, type: "text", sensitive: false })) });
it("bounds production behind a blocked archive destination then commits all 100,000 wide rows", async () => {
  let release: (() => void) | undefined, read = 0, bytes = 0;
  const hash = createHash("sha256");
  const sink = new Writable({ highWaterMark: 8 * 1024, write(chunk, _encoding, done) {
    hash.update(chunk); bytes += chunk.length;
    if (!release) release = done; else done();
  } });
  async function* lines(): AsyncGenerator<ReportLine> {
    for (let i = 0; i < 100000; i++) {
      const text = randomBytes(32).toString("hex");
      const cells = Array.from({ length: 12 }, (_, column) => text + column);
      read++;
      yield { kind: "detail", cells, values: cells, level: 0, label: "" };
    }
  }
  const pending = writeXlsx({ spec, lines: lines(), sink, signal: AbortSignal.timeout(60000) });
  while (!release) await Bun.sleep(5);
  let last = -1;
  while (last !== read) { last = read; await Bun.sleep(100); }
  try { expect(read).toBeGreaterThan(0); expect(read).toBeLessThan(5000); } finally { release(); }
  await pending;
  expect(read).toBe(100000); expect(bytes).toBeGreaterThan(100000); expect(hash.digest("hex")).toHaveLength(64);
}, 65000);

it("aborts a blocked worksheet and reports archive destination failure", async () => {
  for (const mode of ["abort", "error"]) {
    const stop = new AbortController();
    async function* lines(): AsyncGenerator<ReportLine> {
      for (;;) { const cells = [randomBytes(512).toString("hex")]; yield { kind: "detail", cells, values: cells, level: 0, label: "" }; }
    }
    const sink = new Writable({ highWaterMark: 16, write(_data, _enc, done) {
      if (mode === "error") done(new Error("storage unavailable"));
      else { stop.abort(new Error("stopped")); done(); }
    } });
    await expect(writeXlsx({ spec, lines: lines(), sink, signal: stop.signal })).rejects.toThrow(mode === "error" ? "storage unavailable" : "stopped");
  }
});
