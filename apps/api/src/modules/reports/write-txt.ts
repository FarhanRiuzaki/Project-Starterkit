import { reportTextLines } from "@starterkit/shared/report-text-lines";
import { CSV_BOM } from "@starterkit/ui/lib/csv";
import { writeChunk, type WriterInput } from "./writer";

/** Wrap overflow into continuation lines, preserving data at the selected fixed column width. */
export async function writeTxt({ spec, lines, sink, signal }: WriterInput) {
  const newline = spec.output.lineEnding === "crlf" ? "\r\n" : "\n";
  if (spec.output.encoding === "utf-8-bom") await writeChunk(sink, CSV_BOM);
  for await (const line of lines) {
    signal.throwIfAborted();
    for (const text of reportTextLines(spec, line)) await writeChunk(sink, text + newline);
  }
}
