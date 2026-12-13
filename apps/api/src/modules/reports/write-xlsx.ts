import ExcelJS from "exceljs";
import { once } from "node:events";
import { PassThrough } from "node:stream";
import { REPORT_RED, type WriterInput } from "./writer";

/** ExcelJS 4.4.0's StreamBuf never signals backpressure and archiver 7 requires a Node stream.
 * Keep ExcelJS's XML/ZIP generation, replacing only the worksheet input to its archiver.
 */
class StreamingWorkbook extends ExcelJS.stream.xlsx.WorkbookWriter {
  readonly xml = new PassThrough({ highWaterMark: 64 * 1024 });
  declare readonly zip: NodeJS.EventEmitter & { append(input: PassThrough, entry: { name: string }): void; abort(): void };
  _openStream(name: string) {
    if (name !== "/xl/worksheets/sheet1.xml") throw new Error("The report writer supports one worksheet.");
    const xml = this.xml;
    this.zip.append(xml, { name });
    xml.once("finish", () => xml.emit("zipped"));
    return {
      // ExcelJS pauses its own data-event source. The actual Node pipe remains under the archive's flow control.
      pause() {},
      write: (value: string | { toBuffer(): Buffer }) => xml.write(typeof value === "string" ? value : value.toBuffer()),
      end: () => xml.end(),
      on: xml.on.bind(xml),
    };
  }
}
export async function writeXlsx({ spec, lines, sink, signal }: WriterInput) {
  const workbook = new StreamingWorkbook({ stream: sink, useSharedStrings: false, useStyles: true });
  const local = new AbortController(), live = AbortSignal.any([signal, local.signal]);
  const fail = (e: Error) => local.abort(e);
  workbook.zip.on("error", fail);
  sink.on("error", fail);
  const onStop = () => { workbook.zip.abort(); workbook.xml.destroy(); };
  live.addEventListener("abort", onStop, { once: true });
  try {
    const sheet = workbook.addWorksheet("Report");
    sheet.columns = spec.columns.map(c => ({ width: c.layout.width, style: { alignment: { horizontal: c.layout.align } } }));
    for await (const line of lines) {
      live.throwIfAborted();
      if (line.kind === "total" || line.kind === "subtotal") sheet.addRow([line.label]).commit();
      const cells = line.cells.map((text, i) => typeof line.values[i] === "number" && String(line.values[i]) === text ? line.values[i] : text);
      const row = sheet.addRow(cells);
      line.marks?.forEach((mark, i) => {
        if (mark) row.getCell(i + 1).font = mark === "red" ? { bold: true, color: { argb: "FF" + REPORT_RED } } : { bold: true };
      });
      row.commit();
      if (sink.writableNeedDrain) await once(sink, "drain", { signal: live });
      if (workbook.xml.writableNeedDrain) await once(workbook.xml, "drain", { signal: live });
    }
    live.throwIfAborted();
    sheet.commit();
    await new Promise<void>((resolve, reject) => {
      const abort = () => reject(live.reason);
      live.addEventListener("abort", abort, { once: true });
      workbook.commit().then(resolve, reject).finally(() => live.removeEventListener("abort", abort));
    });
  } catch (e) {
    onStop();
    throw live.aborted ? live.reason : e;
  } finally {
    live.removeEventListener("abort", onStop); workbook.zip.removeListener("error", fail); sink.removeListener("error", fail);
  }
}
